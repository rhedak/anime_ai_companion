import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { brainProgram } from "../programs.ts";
import { spawnCli } from "../spawn-cli.ts";
import { acpMcpServers, isBuiltInBrowserTool } from "../browser-service.ts";
import type { ImageInput } from "../images.ts";
import {
  antigravityArgs,
  antigravityLoginHint,
  antigravitySessionMode,
  displayModel,
  interpretAcp,
  parseModels,
  permissionResult,
  pickAntigravityModel,
  promptBlocks,
  type AcpPermission,
  type AntigravityModel,
} from "./antigravity-acp.ts";
import type { Decision, Provider, ProviderEvent, SessionConfig, Usage } from "./types.ts";

type SpawnAgent = (args: string[], cwd: string, env: NodeJS.ProcessEnv) => ChildProcessWithoutNullStreams;

export interface AntigravityOptions {
  config: SessionConfig;
  /** Folder used in chat mode, where she has no tools. */
  chatCwd: string;
  /** Companion instructions, resolved each turn so the current look is included. */
  persona: (config: SessionConfig) => string;
  /** Continue this ACP session after a restart, if it still exists. */
  resumeSessionId?: string;
  /** Test hook. Defaults to `agy` on PATH (or `ANTIGRAVITY_BIN`). */
  spawnAgent?: SpawnAgent;
}

/**
 * Drives the unmodified Google Antigravity CLI over its supported Agent Client Protocol
 * (`agy acp`) using the user's own local installation and sign-in.
 *
 * Approvals pause on `session/request_permission` until the user answers the card.
 * In chat mode every tool permission request is denied on the provider side without a card.
 */
export class AntigravityProvider implements Provider {
  readonly canUseTools = true;
  private config: SessionConfig;
  private readonly chatCwd: string;
  private readonly persona: (config: SessionConfig) => string;
  private readonly spawnAgent: SpawnAgent;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private appliedKey = "";
  private recentStderr: string[] = [];
  private token = 0;
  private sessionIdValue: string | null;
  private stale = true;
  private models: AntigravityModel[] = [];
  private currentModelId = "";
  private appliedMode = "";
  private listener: ((event: ProviderEvent) => void) | null = null;
  private pending = new Map<string, AcpPermission>();
  private tools = new Map<string, { name: string; summary: string }>();
  private waiters = new Map<number | string, { resolve: (value: unknown) => void; reject: (err: Error) => void }>();
  private nextId = 1;
  private tail: Promise<void> = Promise.resolve();
  private interrupted = false;
  private usageValue: Usage = { turns: 0, costUsd: 0, contextTokens: null, contextWindow: null };
  lastError: string | null = null;
  replacedSession = false;

  constructor(opts: AntigravityOptions) {
    this.config = opts.config;
    this.chatCwd = opts.chatCwd;
    this.persona = opts.persona;
    this.spawnAgent = opts.spawnAgent ?? defaultSpawn;
    this.sessionIdValue = opts.resumeSessionId ?? null;
  }

  get name(): string {
    const model = this.modelLabel;
    return model ? `antigravity (${model})` : "antigravity";
  }

  get sessionId(): string | null {
    return this.sessionIdValue;
  }

  get usage(): Usage {
    return this.usageValue;
  }

  get busy(): boolean {
    return this.listener !== null;
  }

  get modelLabel(): string {
    return this.currentModelId ? displayModel(this.models, this.currentModelId) : "";
  }

  get modelId(): string {
    return this.currentModelId;
  }

  get availableModels(): AntigravityModel[] {
    return this.models;
  }

  whenReady(): Promise<void> {
    return this.enqueue(() => this.sync());
  }

  send(text: string, onEvent: (event: ProviderEvent) => void, images: ImageInput[] = []): void {
    if (this.listener) {
      onEvent({ type: "error", message: "Still answering the previous message." });
      return;
    }
    this.listener = onEvent;
    this.interrupted = false;
    void this.enqueue(() => this.turn(text, images));
  }

  respondPermission(id: string, decision: Decision): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    this.reply(pending.rpcId, permissionResult(decision, pending.options));
  }

  interrupt(): boolean {
    if (!this.listener || !this.proc || !this.sessionIdValue) return false;
    this.interrupted = true;
    for (const pending of this.pending.values()) this.reply(pending.rpcId, { outcome: { outcome: "cancelled" } });
    for (const id of this.pending.keys()) this.listener({ type: "permission-cancelled", id });
    this.pending.clear();
    this.notify("session/cancel", { sessionId: this.sessionIdValue });
    return true;
  }

  configure(config: SessionConfig): void {
    if (this.listener) throw new Error("Wait for the current reply to finish first.");
    this.config = config;
    void this.enqueue(() => this.sync());
  }

  setPermissionMode(mode: SessionConfig["permissionMode"]): void {
    this.config = { ...this.config, permissionMode: mode };
    if (!this.listener) void this.enqueue(() => this.sync());
  }

  reset(): void {
    this.token++;
    this.interrupted = true;
    this.sessionIdValue = null;
    this.stale = true;
    this.currentModelId = "";
    this.usageValue = { turns: 0, costUsd: 0, contextTokens: null, contextWindow: null };
    this.dropPending();
    if (this.listener) this.finish({ type: "done" });
    this.kill();
  }

  resume(sessionId: string): void {
    if (this.listener) throw new Error("Wait for the current reply to finish first.");
    this.sessionIdValue = sessionId;
    this.stale = true;
    this.usageValue = { turns: 0, costUsd: 0, contextTokens: null, contextWindow: null };
    this.kill();
  }

  async listSessions(cwd: string): Promise<{ id: string; title: string; modified: Date }[]> {
    return this.enqueue(async () => {
      await this.boot();
      const result = (await this.request("session/list", { cwd })) as { sessions?: unknown };
      const sessions = Array.isArray(result?.sessions) ? result.sessions : [];
      return sessions.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const session = item as { sessionId?: unknown; title?: unknown; updatedAt?: unknown };
        if (typeof session.sessionId !== "string") return [];
        const modified = typeof session.updatedAt === "string" ? new Date(session.updatedAt) : new Date();
        const title = typeof session.title === "string" && session.title.trim() ? session.title.trim() : session.sessionId.slice(0, 8);
        return [{ id: session.sessionId, title, modified: Number.isNaN(modified.getTime()) ? new Date() : modified }];
      });
    });
  }

  close(): void {
    this.token++;
    this.dropPending();
    if (this.listener) this.finish({ type: "error", message: "Stopped." });
    this.kill();
  }

  private cwd(): string {
    return this.config.mode === "work" ? this.config.cwd : this.chatCwd;
  }

  private launchKey(): string {
    return `${brainProgram("antigravity") ?? "agy"}\n${this.cwd()}\n${this.config.browserMcp?.url ?? ""}`;
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.tail.then(job, job);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async sync(): Promise<void> {
    const token = this.token;
    try {
      await this.boot();
      if (token !== this.token) return;
      if (!this.sessionIdValue || this.stale) await this.openSession();
      if (token !== this.token || !this.sessionIdValue) return;
      await this.applyModeAndModel();
      this.lastError = null;
    } catch (err) {
      if (token !== this.token) return;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.kill();
      throw err instanceof Error ? err : new Error(this.lastError);
    }
  }

  private async boot(): Promise<void> {
    const cwd = this.cwd();
    const key = this.launchKey();
    if (this.proc && this.appliedKey === key) return;
    const token = this.token;
    this.kill();
    this.recentStderr = [];
    const proc = this.spawnAgent(antigravityArgs(), cwd, process.env);
    this.proc = proc;
    this.appliedKey = key;
    this.stale = true;
    proc.stdin.on("error", () => {});
    createInterface({ input: proc.stdout }).on("line", (line) => {
      if (this.proc === proc) this.onLine(line);
    });
    proc.stderr.on("data", (chunk) => {
      process.stderr.write(`[antigravity] ${chunk}`);
      const text = String(chunk);
      if (this.proc === proc) {
        this.recentStderr.push(text);
        if (this.recentStderr.length > 20) this.recentStderr.shift();
      }
    });
    proc.on("error", (err) => {
      if (this.proc !== proc) return;
      this.proc = null;
      const message =
        (err as NodeJS.ErrnoException).code === "ENOENT"
          ? "Antigravity CLI (agy) is not installed or not on PATH."
          : `Could not start Antigravity (agy): ${err.message}`;
      this.failWaiters(message);
      if (this.listener) this.finish({ type: "error", message });
    });
    proc.on("close", (code) => {
      if (this.proc !== proc) return;
      this.proc = null;
      const said = this.recentStderr.join("").replace(/\u001b\[[0-9;]*m/g, "").replace(/\r/g, "").trim();
      const message = antigravityLoginHint(`Antigravity (agy) exited (${code ?? "signal"}).${said ? ` ${said.slice(0, 400)}` : ""}`);
      this.recentStderr = [];
      this.failWaiters(message);
      if (this.listener && !this.interrupted) this.finish({ type: "error", message });
    });
    try {
      await this.request("initialize", {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "anime-ai-companion", version: "0.1.0" },
      });
    } catch (err) {
      if (token !== this.token) return;
      throw new Error(antigravityLoginHint(err instanceof Error ? err.message : String(err)));
    }
  }

  private async openSession(): Promise<void> {
    const token = this.token;
    const cwd = this.cwd();
    const mcpServers = acpMcpServers(this.config.browserMcp);
    if (this.sessionIdValue) {
      try {
        this.rememberModels(await this.request("session/load", { sessionId: this.sessionIdValue, cwd, mcpServers }));
        this.stale = false;
        return;
      } catch (err) {
        if (token !== this.token || !this.proc) throw err;
        console.error(`[antigravity] could not resume ${this.sessionIdValue}: ${err instanceof Error ? err.message : err}`);
        this.sessionIdValue = null;
        this.replacedSession = true;
      }
    }
    if (token !== this.token) return;
    this.rememberModels(await this.request("session/new", { cwd, mcpServers }));
    this.stale = false;
  }

  private rememberModels(result: unknown): void {
    const parsed = parseModels(result);
    const body = result as { sessionId?: unknown };
    if (typeof body?.sessionId === "string") this.sessionIdValue = body.sessionId;
    if (parsed.models.length) this.models = parsed.models;
    if (parsed.currentModelId) this.currentModelId = parsed.currentModelId;
  }

  private async applyModeAndModel(): Promise<void> {
    const sessionId = this.sessionIdValue;
    if (!sessionId) return;
    const modeId = antigravitySessionMode(this.config.mode, this.config.permissionMode);
    if (modeId !== this.appliedMode) {
      await this.request("session/set_mode", { sessionId, modeId }).catch(() => undefined);
      this.appliedMode = modeId;
    }
    const wanted = pickAntigravityModel(this.models, this.config.model);
    if (this.config.model.trim() && this.models.length > 0 && !wanted) {
      throw new Error(`Unknown Antigravity model "${this.config.model}".`);
    }
    const target = wanted ?? (this.config.model.trim() || null);
    if (target && target !== this.currentModelId) {
      await this.request("session/set_config_option", { sessionId, configId: "model", value: target })
        .catch(() => this.request("session/set_model", { sessionId, modelId: target }))
        .catch(() => undefined);
      this.currentModelId = target;
    }
  }

  private async turn(text: string, images: ImageInput[]): Promise<void> {
    const token = this.token;
    try {
      await this.sync();
      if (token !== this.token || !this.listener) return;
      if (!this.sessionIdValue) throw new Error(this.lastError ?? "Antigravity has no session.");
      await this.request("session/prompt", {
        sessionId: this.sessionIdValue,
        prompt: promptBlocks(this.persona(this.config), text, images),
      });
      if (token !== this.token || !this.listener) return;
      this.usageValue = { ...this.usageValue, turns: this.usageValue.turns + 1 };
      this.interrupted = false;
      this.finish({ type: "done" });
    } catch (err) {
      if (token !== this.token || !this.listener) return;
      if (this.interrupted) {
        this.interrupted = false;
        this.finish({ type: "done" });
        return;
      }
      this.finish({ type: "error", message: antigravityLoginHint(err instanceof Error ? err.message : String(err)) });
    } finally {
      const mode = antigravitySessionMode(this.config.mode, this.config.permissionMode);
      if (token === this.token && !this.listener && (mode !== this.appliedMode || this.launchKey() !== this.appliedKey)) {
        void this.enqueue(() => this.sync());
      }
    }
  }

  private onLine(line: string): void {
    let msg: { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { message?: string } };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id != null && msg.method == null) {
      const waiter = typeof msg.id === "number" || typeof msg.id === "string" ? this.waiters.get(msg.id) : undefined;
      if (!waiter || (typeof msg.id !== "number" && typeof msg.id !== "string")) return;
      this.waiters.delete(msg.id);
      if (msg.error) waiter.reject(new Error(msg.error.message ?? "Antigravity error"));
      else waiter.resolve(msg.result);
      return;
    }
    if (typeof msg.method !== "string") return;
    const effect = interpretAcp(msg);
    for (const reply of effect.replies) {
      if (reply.error) this.reply(reply.id, undefined, reply.error);
      else this.reply(reply.id, reply.result);
    }
    if (effect.permission) {
      // Chat mode has no tools: deny every permission request without showing a card.
      if (!this.listener || this.config.mode === "chat") {
        this.reply(effect.permission.rpcId, permissionResult("deny", effect.permission.options));
      } else if (
        this.config.permissionMode === "everything" ||
        (this.config.browserMcp && isBuiltInBrowserTool(effect.permission.request.tool, effect.permission.request.summary))
      ) {
        // In Run everything mode (memory-only, work mode only), or for built-in browser tools
        // (which enforce per-site and upload cards in browser-service.ts), pass through.
        this.reply(effect.permission.rpcId, permissionResult("allow", effect.permission.options));
      } else {
        this.pending.set(effect.permission.id, effect.permission);
        this.listener({ type: "permission", request: effect.permission.request });
      }
    }
    for (const event of effect.events) {
      const shown = event.type === "tool" ? this.rememberTool(event) : event;
      this.listener?.(shown);
    }
  }

  private rememberTool(event: Extract<ProviderEvent, { type: "tool" }>): Extract<ProviderEvent, { type: "tool" }> {
    const known = this.tools.get(event.id);
    const name = event.name === "tool" && known ? known.name : event.name;
    const summary = event.summary || known?.summary || "";
    const next = { ...event, name, summary };
    this.tools.set(event.id, { name, summary });
    return next;
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const proc = this.proc;
    if (!proc) return Promise.reject(new Error(this.lastError ?? "Antigravity is not running."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiters.set(id, { resolve, reject });
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  private notify(method: string, params: unknown): void {
    this.proc?.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  private reply(id: number | string, result?: unknown, error?: { code: number; message: string }): void {
    const body = error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result };
    this.proc?.stdin.write(JSON.stringify(body) + "\n");
  }

  private dropPending(): void {
    for (const id of this.pending.keys()) this.listener?.({ type: "permission-cancelled", id });
    this.pending.clear();
  }

  private finish(event: ProviderEvent): void {
    const listener = this.listener;
    if (!listener) return;
    this.listener = null;
    listener(event);
  }

  private failWaiters(message: string): void {
    for (const waiter of this.waiters.values()) waiter.reject(new Error(message));
    this.waiters.clear();
  }

  private kill(): void {
    const proc = this.proc;
    this.proc = null;
    this.appliedKey = "";
    this.failWaiters("Antigravity stopped.");
    proc?.kill();
  }
}

function defaultSpawn(args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
  const program = brainProgram("antigravity") ?? "agy";
  return spawnCli(program, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
}
