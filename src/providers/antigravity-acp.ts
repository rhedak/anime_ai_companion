/**
 * Pure protocol helpers for Google Antigravity's ACP server (`agy acp`).
 * Reuses the shared ACP parsing and permission helpers from `cursor-acp.ts` and `opencode-acp.ts`.
 */
import {
  displayModel,
  interpretAcp,
  parseModels,
  permissionResult,
  promptBlocks,
  type AcpPermission,
  type OpenCodeModel,
} from "./opencode-acp.ts";
import type { Mode, PermissionMode } from "./types.ts";

export { displayModel, interpretAcp, parseModels, permissionResult, promptBlocks };
export type { AcpPermission };
export type AntigravityModel = OpenCodeModel;

/** Arguments passed to the unmodified `agy` binary to start its ACP stdio server. */
export function antigravityArgs(): string[] {
  return ["acp"];
}

/** Maps the companion's mode and permission setting to an ACP session mode id. */
export function antigravitySessionMode(mode: Mode, permissionMode: PermissionMode): string {
  if (mode === "chat") return "ask";
  if (permissionMode === "plan") return "plan";
  return "agent";
}

/**
 * Resolves a model name or id typed by the user (or saved in settings) against the catalog
 * reported by `agy acp`. Returns null when nothing matches.
 */
export function pickAntigravityModel(models: readonly AntigravityModel[], wanted: string): string | null {
  const clean = wanted.trim();
  if (!clean) return null;
  const exact = models.find((m) => m.id === clean);
  if (exact) return exact.id;
  const lower = clean.toLowerCase();
  const byName = models.find((m) => m.id.toLowerCase() === lower || m.name.toLowerCase() === lower);
  return byName ? byName.id : null;
}

/** Adds a sign-in hint when an error looks like missing Antigravity authentication. */
export function antigravityLoginHint(message: string): string {
  if (/auth|login|sign ?in|credential|unauthorized|unauthenticated/i.test(message)) {
    return `${message} Run \`agy\` in a terminal and sign in first.`;
  }
  return message;
}
