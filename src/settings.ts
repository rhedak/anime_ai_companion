import { readFile, writeFile, mkdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, parse } from "node:path";
import { isEffort, type Effort } from "./claude-settings.ts";
import { isPackName } from "./frame-pack.ts";
import { BROWSER_BACKENDS, checkBackendUrl, PAID_SERVICES } from "./studio/backend.ts";

export type ProviderName = "claude" | "ollama" | "cursor" | "opencode" | "antigravity";

/** What happens to a note she proposes in chat: she asks first, she saves it (with an undo), or notes are off. */
export type MemorySaving = "ask" | "auto" | "off";
export const isMemorySaving = (v: unknown): v is MemorySaving => v === "ask" || v === "auto" || v === "off";

export interface Settings {
  /** Which backend powers her. */
  provider: ProviderName;
  /** Model used when the provider is Ollama. */
  ollamaModel: string | null;
  /** How much context Ollama is asked for when she works with tools, in tokens (one of OLLAMA_CONTEXTS). */
  ollamaContext: number;
  /** How many rounds of tool calls a local model may make in one reply before she stops and offers to continue. */
  ollamaSteps: number;
  /** Model id from the Grok Build (previously Cursor) agent's catalog. Null until the first session picks one. */
  cursorModel: string | null;
  /** Model id from opencode's catalog, `provider/model`. Null means the free `opencode/big-pickle` (src/providers/opencode-acp.ts), not opencode's own default. */
  opencodeModel: string | null;
  /** Model id from Antigravity's catalog (`agy acp`). Null uses Antigravity's own default. */
  antigravityModel: string | null;
  /** Folder she works in, in work mode. null until the user picks one. */
  projectDir: string | null;
  chatModel: string;
  workModel: string;
  /** What the companion is called. */
  name: string;
  /** The user gave her this name (typed, /rename, or a card): then it wins over the name of the character of a picture pack. False: she goes by the character's name while a pack is on. */
  nameSet: boolean;
  /** A folder in data/frames shown instead of the drawn avatar (see src/frame-pack.ts); null is the drawn one. */
  framePack: string | null;
  /** The image backend the pack studio talks to: plain http on this computer, or null. Never a key: those come from the environment. */
  studioBackend: string | null;
  /** What one pack made with a paid image service may cost in all, in dollars. */
  studioBudgetUsd: number;
  /** The last address of a model on this computer, so the list in the studio can go back to it after a web service was chosen. */
  studioLocalBackend: string | null;
  /** The user's own Python (a venv's `python`) and the server script it runs, both whole paths: the app only prints the command, it starts nothing from them. */
  studioPython: string | null;
  studioServer: string | null;
  /** How hard Claude thinks: a level, or "default" to follow the user's own Claude Code settings. */
  effort: Effort | "default";
  /** How her notes about the user get saved (chat only). Asking is the default. */
  memorySaving: MemorySaving;
  /** Whether Claude Code loads user-level skills (~/.claude/skills, with hooks off) in work mode. On by default. */
  claudeSkills: boolean;
  /** Tools pre-approved in work mode. Reads in the folder are cheap; everything else asks. */
  allowedTools: string[];
}

export const DEFAULT_NAME = "Risa";

/** The context sizes the page offers for tool work with Ollama; the first is the default. */
export const OLLAMA_CONTEXTS = [16384, 32768, 65536, 131072];

/** The step limits the menu offers. settings.json may hold any whole number up to MAX_OLLAMA_STEPS. */
export const OLLAMA_STEPS = [12, 24, 36, 72, 150];
export const DEFAULT_OLLAMA_STEPS = 36;
const MAX_OLLAMA_STEPS = 500;

const defaults = (): Settings => ({
  provider: "claude",
  ollamaModel: null,
  ollamaContext: OLLAMA_CONTEXTS[0],
  ollamaSteps: DEFAULT_OLLAMA_STEPS,
  cursorModel: null,
  opencodeModel: null,
  antigravityModel: null,
  projectDir: null,
  chatModel: "haiku",
  workModel: "sonnet",
  name: "Risa",
  nameSet: false,
  framePack: null,
  studioBackend: null,
  studioBudgetUsd: 5,
  studioLocalBackend: null,
  studioPython: null,
  studioServer: null,
  effort: "default",
  memorySaving: "ask",
  claudeSkills: true,
  allowedTools: ["Read", "Grep", "Glob"],
});

/** A whole path typed by the user for a program or script: absolute, one line, no control characters or quotes (it is shown in a command, never run by the app). */
export function checkPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  return path.length > 0 && path.length <= 400 && isAbsolute(path) && !/[\u0000-\u001f"'`$]/.test(path) ? path : null;
}

/** Saved settings, then environment overrides (COMPANION_MODEL, COMPANION_WORK_MODEL). */
export async function loadSettings(path: string): Promise<Settings> {
  let saved: Partial<Settings> = {};
  try {
    saved = JSON.parse(await readFile(path, "utf8"));
  } catch {
    // first run
  }
  const settings = { ...defaults(), ...saved };
  settings.name = cleanName(String(settings.name)) ?? DEFAULT_NAME;
  // Settings from before this flag: a name that is not the default was the user's own choice.
  settings.nameSet = typeof saved.nameSet === "boolean" ? saved.nameSet : settings.name !== DEFAULT_NAME;
  if (typeof settings.framePack !== "string" || !isPackName(settings.framePack)) settings.framePack = null;
  settings.studioBackend = checkBackendUrl(process.env.COMPANION_IMAGE_BACKEND ?? settings.studioBackend);
  settings.studioLocalBackend = checkBackendUrl(settings.studioLocalBackend);
  if (settings.studioLocalBackend && (PAID_SERVICES.includes(settings.studioLocalBackend) || BROWSER_BACKENDS.includes(settings.studioLocalBackend))) settings.studioLocalBackend = null;
  settings.studioPython = checkPath(settings.studioPython);
  settings.studioServer = checkPath(settings.studioServer);
  settings.studioBudgetUsd = typeof settings.studioBudgetUsd === "number" && settings.studioBudgetUsd >= 0.5 && settings.studioBudgetUsd <= 200 ? settings.studioBudgetUsd : 5;
  if (settings.effort !== "default" && !isEffort(settings.effort)) settings.effort = "default";
  if (!OLLAMA_CONTEXTS.includes(settings.ollamaContext)) settings.ollamaContext = OLLAMA_CONTEXTS[0];
  if (!Number.isInteger(settings.ollamaSteps) || settings.ollamaSteps < 1 || settings.ollamaSteps > MAX_OLLAMA_STEPS) settings.ollamaSteps = DEFAULT_OLLAMA_STEPS;
  if (!isMemorySaving(settings.memorySaving)) settings.memorySaving = "ask";
  settings.claudeSkills = typeof saved.claudeSkills === "boolean" ? saved.claudeSkills : true;
  if (process.env.COMPANION_MODEL) settings.chatModel = process.env.COMPANION_MODEL;
  if (
    process.env.COMPANION_PROVIDER === "ollama" ||
    process.env.COMPANION_PROVIDER === "claude" ||
    process.env.COMPANION_PROVIDER === "cursor" ||
    process.env.COMPANION_PROVIDER === "opencode" ||
    process.env.COMPANION_PROVIDER === "antigravity"
  ) {
    settings.provider = process.env.COMPANION_PROVIDER;
  }
  if (process.env.OLLAMA_MODEL) settings.ollamaModel = process.env.OLLAMA_MODEL;
  if (process.env.COMPANION_OPENCODE_MODEL) settings.opencodeModel = process.env.COMPANION_OPENCODE_MODEL;
  if (process.env.COMPANION_ANTIGRAVITY_MODEL) settings.antigravityModel = process.env.COMPANION_ANTIGRAVITY_MODEL;
  if (process.env.COMPANION_WORK_MODEL) settings.workModel = process.env.COMPANION_WORK_MODEL;
  return settings;
}

/**
 * Writes the settings the UI changes (provider, Ollama model, project folder) and
 * leaves everything else in the file as the user wrote it, so models set through
 * environment variables are not frozen into it.
 */
export async function saveSettings(path: string, settings: Settings): Promise<void> {
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(await readFile(path, "utf8"));
  } catch {
    // first save
  }
  const { provider, ollamaModel, ollamaContext, ollamaSteps, cursorModel, opencodeModel, antigravityModel, projectDir, effort, name, nameSet, framePack, studioBackend, studioBudgetUsd, studioLocalBackend, studioPython, studioServer, memorySaving, claudeSkills } = settings;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ ...existing, provider, ollamaModel, ollamaContext, ollamaSteps, cursorModel, opencodeModel, antigravityModel, projectDir, effort, name, nameSet, framePack, studioBackend, studioBudgetUsd, studioLocalBackend, studioPython, studioServer, memorySaving, claudeSkills }, null, 2));
}

/**
 * A companion name: 1 to 24 letters, digits, spaces and a little punctuation, or null. The name goes
 * into her system prompt, so nothing that could carry instructions (brackets, newlines, quotes) is allowed.
 */
export function cleanName(input: string): string | null {
  const name = input.replace(/\s+/g, " ").trim();
  return /^[\p{L}\p{N} .'’_-]{1,24}$/u.test(name) && /[\p{L}\p{N}]/u.test(name) ? name : null;
}

export type FolderCheck = { ok: true; dir: string } | { ok: false; reason: string };

/**
 * A work folder must exist and be a directory, and must not be the filesystem
 * root or the whole home directory: she can edit files and run commands there,
 * so the user should pick a project, not everything.
 */
export async function checkProjectDir(input: string): Promise<FolderCheck> {
  const wanted = input.trim().replace(/^~(?=$|[\\/])/, homedir());
  if (!wanted) return { ok: false, reason: "Please enter a folder." };
  let dir: string;
  try {
    dir = await realpath(wanted);
    if (!(await stat(dir)).isDirectory()) return { ok: false, reason: `${wanted} is not a folder.` };
  } catch {
    return { ok: false, reason: `${wanted} does not exist.` };
  }
  if (dir === parse(dir).root || dir === (await realpath(homedir()))) {
    return { ok: false, reason: "Pick a project folder, not your whole home directory or the disk root." };
  }
  return { ok: true, dir };
}
