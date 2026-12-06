import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import {
  antigravityArgs,
  antigravityLoginHint,
  antigravitySessionMode,
  pickAntigravityModel,
} from "../src/providers/antigravity-acp.ts";
import { AntigravityProvider } from "../src/providers/antigravity.ts";
import type { ProviderEvent, SessionConfig } from "../src/providers/types.ts";

function fakeAcpProcess(onRequest: (msg: any, write: (obj: any) => void) => void) {
  const proc = new EventEmitter() as ChildProcessWithoutNullStreams & { killed?: boolean };
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  proc.stdin = stdin as any;
  proc.stdout = stdout as any;
  proc.stderr = stderr as any;
  proc.kill = () => {
    proc.killed = true;
    proc.emit("close", 0);
    return true;
  };
  const write = (obj: any) => stdout.write(JSON.stringify(obj) + "\n");
  let buf = "";
  stdin.on("data", (chunk) => {
    buf += String(chunk);
    let idx: number;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) onRequest(JSON.parse(line), write);
    }
  });
  return proc;
}

const baseConfig = (overrides: Partial<SessionConfig> = {}): SessionConfig => ({
  mode: "work",
  cwd: "/tmp/proj",
  model: "",
  allowedTools: ["Read"],
  permissionMode: "manual",
  claudeSetup: false,
  claudeSkills: false,
  claudeChrome: false,
  effort: null,
  ...overrides,
});

describe("antigravity-acp helpers", () => {
  it("uses unmodified agy acp args and maps session modes", () => {
    assert.deepEqual(antigravityArgs(), ["acp"]);
    assert.equal(antigravitySessionMode("chat", "manual"), "ask");
    assert.equal(antigravitySessionMode("work", "plan"), "plan");
    assert.equal(antigravitySessionMode("work", "manual"), "agent");
  });

  it("matches models by id or display name and adds a login hint on auth errors", () => {
    const models = [
      { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
      { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
    ];
    assert.equal(pickAntigravityModel(models, "gemini-2.5-pro"), "gemini-2.5-pro");
    assert.equal(pickAntigravityModel(models, "Gemini 2.5 Flash"), "gemini-2.5-flash");
    assert.equal(pickAntigravityModel(models, "unknown"), null);
    assert.match(antigravityLoginHint("Unauthenticated"), /Run `agy`/);
    assert.equal(antigravityLoginHint("Network timeout"), "Network timeout");
  });
});

describe("AntigravityProvider", () => {
  it("streams deltas, surfaces work-mode permission cards, and lists sessions over ACP", async () => {
    const seenMethods: string[] = [];
    let permissionReply: any = null;
    let promptRpcId: number | null = null;
    let writer: ((obj: any) => void) | null = null;

    const provider = new AntigravityProvider({
      config: baseConfig(),
      chatCwd: "/tmp/chat",
      persona: () => "You are Risa.",
      spawnAgent: (args) => {
        assert.deepEqual(args, ["acp"]);
        return fakeAcpProcess((msg, write) => {
          writer = write;
          if (msg.method) seenMethods.push(msg.method);
          if (msg.method === "initialize") {
            write({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
          } else if (msg.method === "session/new") {
            write({
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                sessionId: "sess-1",
                models: {
                  currentModelId: "gemini-2.5-pro",
                  availableModels: [{ modelId: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
                },
              },
            });
          } else if (msg.method === "session/set_mode") {
            write({ jsonrpc: "2.0", id: msg.id, result: {} });
          } else if (msg.method === "session/list") {
            write({
              jsonrpc: "2.0",
              id: msg.id,
              result: { sessions: [{ sessionId: "sess-1", title: "Hello", updatedAt: "2026-12-04T00:00:00Z" }] },
            });
          } else if (msg.method === "session/prompt") {
            promptRpcId = msg.id;
            // Ask for tool permission mid-turn
            write({
              jsonrpc: "2.0",
              id: "perm-rpc-1",
              method: "session/request_permission",
              params: {
                sessionId: "sess-1",
                toolCall: { toolCallId: "tc-1", title: "Run npm test", kind: "execute", rawInput: { command: "npm test" } },
                options: [
                  { optionId: "allow-once", kind: "allow_once", name: "Allow once" },
                  { optionId: "reject-once", kind: "reject_once", name: "Deny" },
                ],
              },
            });
          } else if (msg.id === "perm-rpc-1") {
            permissionReply = msg.result;
            write({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "sess-1",
                update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "[emotion:happy] Tests passed!" } },
              },
            });
            write({ jsonrpc: "2.0", id: promptRpcId, result: { stopReason: "end_turn" } });
          }
        });
      },
    });

    const events: ProviderEvent[] = [];
    await new Promise<void>((resolve) => {
      provider.send("Run the tests", (ev) => {
        events.push(ev);
        if (ev.type === "permission") provider.respondPermission(ev.request.id, "allow");
        if (ev.type === "done" || ev.type === "error") resolve();
      });
    });

    assert.ok(seenMethods.includes("initialize"));
    assert.ok(seenMethods.includes("session/new"));
    assert.equal(provider.modelLabel, "Gemini 2.5 Pro");
    assert.deepEqual(permissionReply, { outcome: { outcome: "selected", optionId: "allow-once" } });
    assert.ok(events.some((e) => e.type === "delta" && e.text.includes("Tests passed!")));
    assert.equal(events.at(-1)?.type, "done");

    const listed = await provider.listSessions("/tmp/proj");
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, "sess-1");

    assert.ok(writer);
    provider.close();
  });

  it("denies tool permission requests automatically in chat mode without showing a card", async () => {
    let permissionReply: any = null;
    let promptRpcId: number | null = null;

    const provider = new AntigravityProvider({
      config: baseConfig({ mode: "chat" }),
      chatCwd: "/tmp/chat",
      persona: () => "You are Risa.",
      spawnAgent: () =>
        fakeAcpProcess((msg, write) => {
          if (msg.method === "initialize") write({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
          else if (msg.method === "session/new") write({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-chat" } });
          else if (msg.method === "session/set_mode") write({ jsonrpc: "2.0", id: msg.id, result: {} });
          else if (msg.method === "session/prompt") {
            promptRpcId = msg.id;
            write({
              jsonrpc: "2.0",
              id: "perm-chat-1",
              method: "session/request_permission",
              params: {
                sessionId: "sess-chat",
                toolCall: { toolCallId: "tc-chat", title: "bash", kind: "execute" },
                options: [
                  { optionId: "allow-once", kind: "allow_once", name: "Allow" },
                  { optionId: "reject-once", kind: "reject_once", name: "Deny" },
                ],
              },
            });
          } else if (msg.id === "perm-chat-1") {
            permissionReply = msg.result;
            write({ jsonrpc: "2.0", id: promptRpcId, result: { stopReason: "end_turn" } });
          }
        }),
    });

    const events: ProviderEvent[] = [];
    await new Promise<void>((resolve) => {
      provider.send("hi", (ev) => {
        events.push(ev);
        if (ev.type === "done" || ev.type === "error") resolve();
      });
    });

    assert.equal(events.some((e) => e.type === "permission"), false);
    assert.deepEqual(permissionReply, { outcome: { outcome: "selected", optionId: "reject-once" } });
    provider.close();
  });

  it("passes the built-in browser HTTP MCP server in session/new when browserMcp is configured", async () => {
    let seenMcpServers: any = null;
    const provider = new AntigravityProvider({
      config: baseConfig({
        browserMcp: { name: "anaico-browser", url: "http://127.0.0.1:43210/mcp", token: "secret-tok" },
      }),
      chatCwd: "/tmp/chat",
      persona: () => "You are Risa.",
      spawnAgent: () =>
        fakeAcpProcess((msg, write) => {
          if (msg.method === "initialize") write({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
          else if (msg.method === "session/new") {
            seenMcpServers = msg.params?.mcpServers;
            write({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-mcp" } });
          } else if (msg.method === "session/set_mode") {
            write({ jsonrpc: "2.0", id: msg.id, result: {} });
          }
        }),
    });

    await provider.whenReady();
    assert.deepEqual(seenMcpServers, [
      {
        type: "http",
        name: "anaico-browser",
        url: "http://127.0.0.1:43210/mcp",
        headers: [{ name: "Authorization", value: "Bearer secret-tok" }],
      },
    ]);
    provider.close();
  });

  it("auto-approves tool requests in work mode when permissionMode is everything", async () => {
    let permissionReply: any = null;
    let promptRpcId: number | null = null;

    const provider = new AntigravityProvider({
      config: baseConfig({ mode: "work", permissionMode: "everything" }),
      chatCwd: "/tmp/chat",
      persona: () => "You are Risa.",
      spawnAgent: () =>
        fakeAcpProcess((msg, write) => {
          if (msg.method === "initialize") write({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } });
          else if (msg.method === "session/new") write({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-all" } });
          else if (msg.method === "session/set_mode") write({ jsonrpc: "2.0", id: msg.id, result: {} });
          else if (msg.method === "session/prompt") {
            promptRpcId = msg.id;
            write({
              jsonrpc: "2.0",
              id: "perm-all-1",
              method: "session/request_permission",
              params: {
                sessionId: "sess-all",
                toolCall: { toolCallId: "tc-all", title: "read_file", kind: "read" },
                options: [
                  { optionId: "allow-once", kind: "allow_once", name: "Allow" },
                  { optionId: "reject-once", kind: "reject_once", name: "Deny" },
                ],
              },
            });
          } else if (msg.id === "perm-all-1") {
            permissionReply = msg.result;
            write({ jsonrpc: "2.0", id: promptRpcId, result: { stopReason: "end_turn" } });
          }
        }),
    });

    const events: ProviderEvent[] = [];
    await new Promise<void>((resolve) => {
      provider.send("check files", (ev) => {
        events.push(ev);
        if (ev.type === "done" || ev.type === "error") resolve();
      });
    });

    assert.equal(events.some((e) => e.type === "permission"), false);
    assert.deepEqual(permissionReply, { outcome: { outcome: "selected", optionId: "allow-once" } });
    provider.close();
  });
});
