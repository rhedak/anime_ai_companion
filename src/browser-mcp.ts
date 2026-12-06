import http from "node:http";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type McpContentItem =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface McpToolResult {
  content: McpContentItem[];
  isError?: boolean;
}

export interface BrowserMcpServer {
  url: string;
  token: string;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 1024 * 1024;
const PROTOCOL_VERSION = "2024-11-05";

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

/**
 * Starts a loopback-only HTTP MCP server (JSON-RPC 2.0 on POST /mcp) protected by a
 * random per-start Bearer token. Used to expose the built-in browser tools to brains.
 */
export async function startBrowserMcpServer(opts: {
  tools: readonly McpToolDef[];
  callTool: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>;
}): Promise<BrowserMcpServer> {
  const token = crypto.randomBytes(32).toString("hex");
  const expectedAuth = `Bearer ${token}`;

  const server = http.createServer(async (req, res) => {
    const auth = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
    if (!safeEqual(auth, expectedAuth)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    if (req.url !== "/mcp") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    if (req.method === "DELETE") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST, DELETE" });
      res.end();
      return;
    }

    let raw: string;
    try {
      raw = await readBody(req);
    } catch (err) {
      sendJson(res, 413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: String(err) } });
      return;
    }

    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }

    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      sendJson(res, 400, { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Invalid Request" } });
      return;
    }

    // Notifications carry no id and expect 202 Accepted with no body.
    if (msg.id === undefined || msg.id === null) {
      res.writeHead(202);
      res.end();
      return;
    }

    const id = msg.id;
    try {
      switch (msg.method) {
        case "initialize":
          sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: { tools: {} },
              serverInfo: { name: "anaico-browser", version: "1.0.0" },
            },
          });
          return;
        case "ping":
          sendJson(res, 200, { jsonrpc: "2.0", id, result: {} });
          return;
        case "tools/list":
          sendJson(res, 200, { jsonrpc: "2.0", id, result: { tools: opts.tools } });
          return;
        case "tools/call": {
          const name = msg.params?.name;
          const args = msg.params?.arguments && typeof msg.params.arguments === "object" ? msg.params.arguments : {};
          if (typeof name !== "string" || !opts.tools.some((t) => t.name === name)) {
            sendJson(res, 200, {
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: `Unknown tool: ${String(name)}` },
            });
            return;
          }
          const result = await opts.callTool(name, args);
          sendJson(res, 200, { jsonrpc: "2.0", id, result });
          return;
        }
        default:
          sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Method not found: ${msg.method}` },
          });
      }
    } catch (err) {
      sendJson(res, 200, {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
          isError: true,
        },
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    token,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
