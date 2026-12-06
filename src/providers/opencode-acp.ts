import type { ImageInput } from "../images.ts";
import { summarizeTool } from "./claude-stream.ts";
import { permissionResult } from "./cursor-acp.ts";
import type { Mode, PermissionMode, PermissionRequest, ProviderEvent } from "./types.ts";

/** A model opencode offers, as `provider/model` (optionally with a `/variant` suffix). */
export interface OpenCodeModel {
  id: string;
  name: string;
}

export interface AcpPermission {
  /** Id the browser uses; the JSON-RPC id is kept beside it by the provider. */
  id: string;
  rpcId: number | string;
  request: PermissionRequest;
  options: { optionId: string; kind: string }[];
}

export interface AcpReply {
  id: number | string;
  result?: unknown;
  error?: { code: number; message: string };
}

/** What one line from `opencode acp` means for the companion. */
export interface AcpEffect {
  events: ProviderEvent[];
  replies: AcpReply[];
  permission?: AcpPermission;
}

/**
 * `opencode acp` has no `--force` equivalent we are allowed to pass: the app's safety rules
 * forbid a skip-permissions flag, so approvals are always handled through the permission config
 * below. Run Everything stays a Grok Build (previously Cursor)-only mode. `--pure` keeps external plugins out of the run,
 * but opencode 2.x removed that flag (the ACP command then exits 1 with "Unrecognized flag: --pure"),
 * so it is only passed when the installed version still takes it.
 * 
 * v2 accepts `--print-logs` with lowercase `--log-level error` (and logs go to stderr when run as acp).
 */
export function opencodeArgs(supportsPure = true): string[] {
  // The log flags are on both. A failed model call (quota used up, a bad key) may never answer the prompt over ACP; the error goes to opencode's log
  // only, so it is printed to stderr to be read there (see opencodeStreamError).
  if (supportsPure) return ["acp", "--pure", "--print-logs", "--log-level", "ERROR"];
  return ["acp", "--print-logs", "--log-level", "error"];
}

/**
 * The reason a model call failed, if this stderr text (opencode's log, see opencodeArgs) says so for this session's own reply. `small=false` leaves out the
 * title agent's call, which fails the same way a moment later. The retry wrapper's "Failed after N attempts. Last error:" and the error class are dropped.
 *
 * 1.x logs `message="stream error" ... error.error="..."`; 2.x logs a step that died as `message="Failed to drain Session" cause="AI.Error: ..."`
 * with `sessionID=` (v2's prompt then rejects too, but its ACP message is only "Authentication required" or "provider error").
 */
export function opencodeStreamError(log: string, sessionId: string): string | null {
  for (const raw of log.split("\n")) {
    const line = raw.replace(/\r/g, "");
    if (!/level=ERROR/.test(line)) continue;
    let said: string | undefined;
    if (/message="stream error"/.test(line) && /\bsmall=false\b/.test(line) && line.includes(`session.id=${sessionId}`)) {
      said = /\berror\.error="(.*)"\s*$/.exec(line)?.[1];
    } else if (/message="Failed to drain Session"/.test(line) && line.includes(`sessionID=${sessionId}`)) {
      const cause = /\bcause="(.*)"\s+role=/.exec(line)?.[1];
      said = cause && /AI\.Error(?:\.[A-Za-z]+)?:\s*(.+)/.exec(cause)?.[1];
    }
    if (!said) continue;
    const text = said
      .replace(/\\n/g, "\n")
      .replace(/\\"/g, '"')
      .split("\n")[0]
      .replace(/^AI_\w+:\s*/, "")
      .replace(/^AI\.Error(?:\.[A-Za-z]+)?:\s*/, "")
      .replace(/^Failed after \d+ attempts\. Last error:\s*/i, "")
      .trim();
    if (text) return text;
  }
  return null;
}

/**
 * Whether this opencode still takes the `--pure` flag. 1.x keeps it; 2.x (`@opencode/cli`) dropped it from every
 * command, so its `--version` starts with 2. An unknown or unreadable answer keeps the flag, opencode's default.
 */
export function opencodeSupportsPure(version: string): boolean {
  const major = /(\d+)\.\d+/.exec(version)?.[1]; // "1.19.3", "v2.1.0", and "opencode v2.0.32" (what 2.x prints)
  return major === undefined || Number(major) < 2;
}

/**
 * The config handed to opencode on every start, through OPENCODE_CONFIG_CONTENT (highest
 * priority). Three shapes: chat asks about every tool, and the provider answers every such
 * request with a refusal itself, so she cannot touch the disk (denying them in the config
 * instead sends the model a request with no tools in it, which opencode's free models turn away
 * with "free tier can only be used from within OpenCode"); work with
 * Everything allowed (an opt-in that resets to Ask each server start, the analogue of Grok Build's
 * Run Everything) lets every tool run; work otherwise forces Ask everywhere except the
 * pre-approved reads the user already trusts. This matters because opencode's own defaults are
 * permissive and would run tools unwatched.
 *
 * This uses the v1 config shape (`permission` object). Checked against opencode 2.0.32 over ACP: it still honours
 * this block (a shell command raises a permission request, and `"*": "allow"` lets it through), whereas with no
 * config at all 2.x runs the command unasked. So the block must always be sent; a later 2.x that stops honouring
 * it would run tools unwatched, which is why the provider is not the default brain.
 */
export function opencodeConfig(mode: Mode, permissionMode: PermissionMode, allowedTools: string[]): string {
  if (mode === "chat") return JSON.stringify({ autoupdate: false, permission: { "*": "ask" } });
  if (permissionMode === "everything") return JSON.stringify({ autoupdate: false, permission: { "*": "allow" } });
  const permission: Record<string, unknown> = { "*": "ask" };
  const trusted = new Set(allowedTools.map((name) => name.toLowerCase()));
  for (const tool of ["read", "glob", "grep", "list"]) {
    if (trusted.has(tool)) permission[tool] = "allow";
  }
  return JSON.stringify({ autoupdate: false, permission });
}

/** Chat uses the read-only Plan agent; work uses Build unless the user asked to plan first. */
export function opencodeSessionMode(mode: Mode, permissionMode: PermissionMode): string {
  return mode === "work" && permissionMode !== "plan" ? "build" : "plan";
}

/**
 * An empty wish keeps opencode's own configured default. A wish may be the full id
 * (`provider/model`), the display name, or the bare model id; a typo returns null so it is
 * refused instead of silently switching model.
 */
export function pickOpenCodeModel(models: OpenCodeModel[], wanted: string | null): string | null {
  const wish = wanted?.trim();
  if (!wish) return null;
  return (
    models.find((m) => m.id === wish)?.id ??
    models.find((m) => m.name.toLowerCase() === wish.toLowerCase())?.id ??
    models.find((m) => m.id.split("/").pop() === wish)?.id ??
    null
  );
}

/**
 * What opencode starts with when the user has not picked a model in the menu: its own free "Big Pickle". Without this a computer that has an `OPENAI_API_KEY` (or another
 * provider's key) in its environment starts on a paid model, and one with none on a model it cannot use. null when this opencode does not list it: its own default stays.
 */
export const DEFAULT_OPENCODE_MODEL = "opencode/big-pickle";

export function defaultOpenCodeModel(models: OpenCodeModel[]): string | null {
  return models.find((m) => m.id === DEFAULT_OPENCODE_MODEL)?.id ?? null;
}

export function displayModel(models: OpenCodeModel[], id: string): string {
  return models.find((m) => m.id === id)?.name ?? id;
}

/** Persona plus the user's text, then any pictures. ACP has no system-prompt field. */
export function promptBlocks(persona: string, text: string, images: ImageInput[] = []): unknown[] {
  const body = text.trim();
  const message = body || (images.length ? "The user sent a picture." : "");
  return [
    {
      type: "text",
      text: `${persona.trim()}\n\nThe user's message follows. Follow the companion instructions above in your reply, and do not quote them.\n\n${message}`,
    },
    ...images.map((image) => ({ type: "image", data: image.data, mimeType: image.mediaType })),
  ];
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // a bare command string
    }
    return value ? { command: value } : {};
  }
  return {};
}

function toolStatus(status: unknown): "running" | "done" | "error" | null {
  const value = typeof status === "string" ? status.toLowerCase() : "";
  if (value === "completed" || value === "done") return "done";
  if (value === "failed" || value === "error") return "error";
  if (value === "in_progress" || value === "running" || value === "pending") return "running";
  return null;
}

function toolEvent(toolCall: Record<string, unknown>, status: "running" | "done" | "error"): ProviderEvent {
  const name = typeof toolCall.name === "string" ? toolCall.name : typeof toolCall.kind === "string" ? toolCall.kind : "tool";
  const input = asRecord(toolCall.rawInput);
  const id = String(toolCall.toolCallId ?? toolCall.id ?? name);
  return { type: "tool", id, name, summary: summarizeTool(name, input), status };
}

function textOf(content: unknown): string {
  if (!content || typeof content !== "object") return "";
  const block = content as { type?: string; text?: string };
  return block.type === "text" && typeof block.text === "string" ? block.text : "";
}

function permissionOptions(raw: unknown): { optionId: string; kind: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const option = item as { optionId?: unknown; kind?: unknown };
    return typeof option.optionId === "string" ? [{ optionId: option.optionId, kind: typeof option.kind === "string" ? option.kind : "" }] : [];
  });
}

/**
 * Translate one JSON-RPC message from `opencode acp`. Responses to our own requests are not
 * handled here; the provider matches those by id. opencode speaks standard ACP: streamed text
 * and tool calls arrive as `session/update`, approvals as `session/request_permission`.
 */
export function interpretAcp(msg: { id?: unknown; method?: unknown; params?: unknown }): AcpEffect {
  const effect: AcpEffect = { events: [], replies: [] };
  if (typeof msg.method !== "string") return effect;
  const params = (msg.params ?? {}) as Record<string, unknown>;
  const rpcId = typeof msg.id === "number" || typeof msg.id === "string" ? msg.id : null;

  if (msg.method === "session/update") {
    const update = (params.update ?? {}) as Record<string, unknown>;
    const kind = update.sessionUpdate;
    if (kind === "agent_message_chunk") {
      const text = textOf(update.content);
      if (text) effect.events.push({ type: "delta", text });
    } else if (kind === "tool_call" || kind === "tool_call_update") {
      const status = toolStatus(update.status);
      if (status) effect.events.push(toolEvent(update, status));
    }
    return effect;
  }

  if (msg.method === "session/request_permission" && rpcId !== null) {
    const toolCall = asRecord(params.toolCall);
    const options = permissionOptions(params.options);
    const name = typeof toolCall.name === "string" ? toolCall.name : typeof toolCall.kind === "string" ? toolCall.kind : "tool";
    const input = asRecord(toolCall.rawInput);
    const summary = summarizeTool(name, input);
    const title = typeof toolCall.title === "string" ? toolCall.title : "";
    effect.permission = {
      id: `perm-${rpcId}`,
      rpcId,
      options,
      request: {
        id: `perm-${rpcId}`,
        tool: name,
        summary: summary || title,
        input,
        ...(title && title !== summary ? { description: title } : {}),
      },
    };
    return effect;
  }

  if (rpcId !== null) {
    effect.replies.push({ id: rpcId, error: { code: -32601, message: `Not handled: ${msg.method}` } });
  }
  return effect;
}

/** The result of `session/new` or `session/load`: the models on offer and the one in use. */
export function parseModels(result: unknown): { models: OpenCodeModel[]; currentModelId: string } {
  const body = (result ?? {}) as {
    models?: { currentModelId?: unknown; availableModels?: unknown };
    configOptions?: unknown;
  };
  const options = Array.isArray(body.configOptions) ? body.configOptions : [];
  const modelOption = options.find((option) => {
    if (!option || typeof option !== "object") return false;
    const o = option as { id?: unknown; category?: unknown };
    return o.id === "model" || o.category === "model";
  }) as { currentValue?: unknown; options?: unknown } | undefined;
  if (modelOption) {
    const raw = Array.isArray(modelOption.options) ? modelOption.options : [];
    const models = raw.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const option = item as { value?: unknown; name?: unknown };
      return typeof option.value === "string" ? [{ id: option.value, name: typeof option.name === "string" ? option.name : option.value }] : [];
    });
    const currentModelId = typeof modelOption.currentValue === "string" ? modelOption.currentValue : "";
    if (models.length || currentModelId) return { models, currentModelId };
  }

  const available = Array.isArray(body.models?.availableModels) ? body.models.availableModels : [];
  const models = available.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const model = item as { modelId?: unknown; name?: unknown };
    return typeof model.modelId === "string" ? [{ id: model.modelId, name: typeof model.name === "string" ? model.name : model.modelId }] : [];
  });
  const currentModelId = typeof body.models?.currentModelId === "string" ? body.models.currentModelId : "";
  return { models, currentModelId };
}

export { permissionResult };

/**
 * What the page shows when opencode answers a message with an error. Most are shown as they are; the one a user cannot fix from here is said plainly:
 * opencode's own service turns a network away (its free models, "abusive traffic from this IP address", which shared and cloud addresses can hit), and that
 * is neither this app's doing nor a broken install.
 */
export function opencodeErrorText(message: string): string {
  if (/free models? (aren'?t|are not) available|abusive traffic/i.test(message)) {
    return `opencode's service refused this request, so this is not a problem in the app or in your install: ${message.replace(/^\s*Internal error:?\s*/i, "").trim()} It tends to happen on shared or cloud network addresses. Try again later or from another network, or choose another brain in the Brain menu (Ollama runs on your own computer).`;
  }
  if (/free usage limit reached/i.test(message)) {
    return `${message.replace(/\s+$/, "")} The free quota for this model is used up, which is neither the app's doing nor a broken install. Choose another model in the model menu (the other free ones may still have quota, and so may your own providers), or subscribe to OpenCode Go at https://opencode.ai/go.`;
  }
  if (/database is not empty|no session table/i.test(message)) {
    return `${message} opencode keeps its data in one folder shared by every version, and a different version (1.x and 2.x differ) has written to it. Use the same opencode version as before, or move that folder aside (\`opencode debug paths\` names it on the "data" line) to start fresh; this removes its saved logins and sessions.`;
  }
  return message;
}
