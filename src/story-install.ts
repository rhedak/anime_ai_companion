/**
 * Downloads a Story mode scenario from the story list (`stories.json` on the packs site) into `data/stories/<id>/`.
 *
 * Nothing is fetched until the page asks: the list when the player opens "Stories to download" in the Story picker, an archive only after the
 * player said yes to a question that gives its size and host. The archive is checked (size, sha256, every file name and the story itself,
 * `src/story-archive.ts`) before anything is written, unpacked into a temporary folder and renamed into place. A story folder that this
 * installer did not put there (the player's own) is never replaced; one it did put there is replaced only by a newer download the player
 * asked for. `COMPANION_STORY_INDEX` points at another list, or `off` turns the list off.
 */
import { randomBytes, createHash } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDownloadUrl, isLoopbackHttp, isRemoteUrl } from "./pack-index.ts";
import { defaultPackFetch, downloadChecked, unreachable, versionHigher, type PackFetch, type PackFetchResponse, type PackProgress } from "./pack-install.ts";
import { restoreStoryArchive } from "./story-archive.ts";
import { parseStoryIndex, type StoryIndex, type StoryIndexEntry, type StoryIndexResult } from "./story-index.ts";
import { isStoryId } from "./story.ts";

export const DEFAULT_STORY_INDEX_URL = "https://rhedak.github.io/anime_ai_companion-packs/stories.json";
const INDEX_TIMEOUT_MS = 8_000;
const MAX_INDEX_BYTES = 1_000_000;
/** Written inside an installed story. A dotfile: the story never reads it. */
export const STORY_MARKER = ".story-install.json";

/** `COMPANION_STORY_INDEX`, or the packs site's list when it is unset. `off` or an empty value turns it off. */
export function storyIndexUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  if (Object.prototype.hasOwnProperty.call(env, "COMPANION_STORY_INDEX")) {
    const value = (env.COMPANION_STORY_INDEX ?? "").trim();
    return value === "" || value.toLowerCase() === "off" ? null : value;
  }
  return DEFAULT_STORY_INDEX_URL;
}

/** A story on the list, as the Story picker shows it. */
export interface RemoteStory {
  id: string;
  title: string;
  subtitle?: string;
  blurb?: string;
  notice?: string;
  credit?: string;
  aiMade?: boolean;
  version: string;
  bytes: number;
  /** The host the archive is fetched from, which sees the player's IP address. */
  host: string;
  /** The version on this computer when this installer put it there; null when it is not here. */
  installed: string | null;
  /** A folder of that name is here that this installer did not put there: the list's story cannot be installed over it. */
  blocked: boolean;
  /** The list has other files for the installed copy (and not an older version). */
  update: boolean;
}

export type StoryInstallResult = { ok: true; status: "installed" | "already"; id: string; version: string; updated: boolean } | { ok: false; reason: string };

export interface StoryInstaller {
  /** Fetches and checks the list. A failure is `{ ok: false }` with a sentence for the player, never a throw. */
  loadIndex(): Promise<StoryIndexResult>;
  /** The list's stories with what is on this computer, for the picker. Loads the list, unless `fetch` is false and it is already loaded. */
  list(fetch?: boolean): Promise<{ ok: true; stories: RemoteStory[] } | { ok: false; reason: string }>;
  /** Downloads, checks and installs one story from the list as it was last loaded. */
  install(id: string, onProgress?: (event: PackProgress) => void): Promise<StoryInstallResult>;
  /** The version an installed story came as, or null for a story this installer did not put there. */
  installed(id: string): Promise<{ version: string; sha256: string } | null>;
}

export function createStoryInstaller(options: { destDir: string; indexUrl?: string | null; fetch?: PackFetch }): StoryInstaller {
  const destDir = options.destDir;
  const indexUrl = options.indexUrl === undefined ? DEFAULT_STORY_INDEX_URL : options.indexUrl;
  const fetchImpl = options.fetch ?? defaultPackFetch;
  const allowLoopbackHttp = indexUrl !== null && isLoopbackHttp(indexUrl);
  let cached: StoryIndex | null = null;
  const inflight = new Map<string, Promise<StoryInstallResult>>();

  async function loadIndex(): Promise<StoryIndexResult> {
    if (indexUrl === null) return { ok: false, reason: "No story list is configured (COMPANION_STORY_INDEX is off)." };
    if (!isDownloadUrl(indexUrl) && !isLoopbackHttp(indexUrl)) return { ok: false, reason: "The story list address must be https." };
    let response: PackFetchResponse;
    try {
      response = await fetchImpl(indexUrl, { signal: AbortSignal.timeout(INDEX_TIMEOUT_MS) });
    } catch (err) {
      return { ok: false, reason: unreachable("The story list", err, "Stories") };
    }
    if (!isRemoteUrl(response.url || indexUrl, { allowLoopbackHttp })) return { ok: false, reason: "The story list moved to an address that is not https." };
    if (response.status === 404) return { ok: false, reason: "There is no story list at that address yet." };
    if (!response.ok) return { ok: false, reason: `The story list answered ${response.status}.` };
    let bytes: Buffer;
    try {
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (err) {
      return { ok: false, reason: unreachable("The story list", err, "Stories") };
    }
    if (bytes.length > MAX_INDEX_BYTES) return { ok: false, reason: "The story list is too large." };
    let parsed: unknown;
    try {
      parsed = JSON.parse(bytes.toString("utf8"));
    } catch {
      return { ok: false, reason: "The story list is not JSON." };
    }
    const checked = parseStoryIndex(parsed, { allowLoopbackHttp });
    if (!checked.ok) return { ok: false, reason: `The story list could not be read. ${checked.reason}` };
    cached = checked.index;
    return checked;
  }

  async function readMarker(id: string): Promise<{ id: string; version: string; sha256: string } | null> {
    const raw = await readFile(join(destDir, id, STORY_MARKER), "utf8").catch(() => null);
    if (!raw) return null;
    try {
      const v = JSON.parse(raw);
      return v && v.id === id && typeof v.version === "string" && typeof v.sha256 === "string" ? { id, version: v.version, sha256: v.sha256 } : null;
    } catch {
      return null;
    }
  }

  async function describe(entry: StoryIndexEntry): Promise<RemoteStory> {
    const here = await stat(join(destDir, entry.id)).catch(() => null);
    const marker = here ? await readMarker(entry.id) : null;
    const update = Boolean(marker && marker.sha256 !== entry.hashes.sha256 && !versionHigher(marker.version, entry.version));
    const story: RemoteStory = {
      id: entry.id,
      title: entry.title,
      version: entry.version,
      bytes: entry.sizes.archiveBytes,
      host: new URL(entry.url).hostname,
      installed: marker?.version ?? null,
      blocked: Boolean(here && !marker),
      update,
    };
    for (const key of ["subtitle", "blurb", "notice", "credit"] as const) if (entry[key]) story[key] = entry[key];
    if (typeof entry.aiMade === "boolean") story.aiMade = entry.aiMade;
    return story;
  }

  async function installOne(id: string, onProgress?: (event: PackProgress) => void): Promise<StoryInstallResult> {
    if (!isStoryId(id)) return { ok: false, reason: `"${id}" is not a usable story name.` };
    const entry = cached?.stories.find((s) => s.id === id);
    if (!entry) return { ok: false, reason: `The story list has no story called "${id}". Open the list again.` };
    const dest = join(destDir, id);
    const here = await stat(dest).catch(() => null);
    const marker = here ? await readMarker(id) : null;
    if (here && !marker) return { ok: false, reason: `data/stories/${id} is already there and is not a downloaded story, so it was left as it is.` };
    if (marker?.sha256 === entry.hashes.sha256) return { ok: true, status: "already", id, version: marker.version, updated: false };

    const body = await downloadChecked({ fetch: fetchImpl, url: entry.url, expected: entry.sizes.archiveBytes, tmpDir: destDir, id, allowLoopbackHttp, what: "story", onProgress });
    if (typeof body === "string") return { ok: false, reason: body };
    onProgress?.({ phase: "verify", id });
    if (createHash("sha256").update(body).digest("hex") !== entry.hashes.sha256) {
      return { ok: false, reason: "The download does not match the sha256 in the story list, so it was not installed." };
    }
    const nonce = randomBytes(4).toString("hex");
    const staging = join(destDir, `.staging-${id}-${nonce}`);
    let backup: string | null = null;
    let placed = false;
    try {
      onProgress?.({ phase: "restore", id });
      const restored = await restoreStoryArchive(body, staging, id);
      if (!restored.ok) return { ok: false, reason: `The story could not be installed. ${restored.reason}` };
      await writeFile(join(staging, STORY_MARKER), `${JSON.stringify({ id, version: entry.version, sha256: entry.hashes.sha256 })}\n`);
      if (here) {
        backup = join(destDir, `.old-${id}-${nonce}`);
        await rename(dest, backup);
      }
      await rename(staging, dest);
      placed = true;
      onProgress?.({ phase: "done", id });
      return { ok: true, status: "installed", id, version: entry.version, updated: Boolean(here) };
    } catch (err) {
      if (backup && !placed) await rename(backup, dest).catch(() => {});
      return { ok: false, reason: `The story could not be put in place (${err instanceof Error ? err.message : "unknown error"}).` };
    } finally {
      if (!placed) await rm(staging, { recursive: true, force: true }).catch(() => {});
      if (placed && backup) await rm(backup, { recursive: true, force: true }).catch(() => {});
    }
  }

  return {
    loadIndex,
    async list(fetch = true) {
      if (!fetch && cached) return { ok: true, stories: await Promise.all(cached.stories.map(describe)) };
      const loaded = await loadIndex();
      if (!loaded.ok) return loaded;
      return { ok: true, stories: await Promise.all(loaded.index.stories.map(describe)) };
    },
    install(id, onProgress) {
      const running = inflight.get(id);
      if (running) return running;
      const job = installOne(id, onProgress).finally(() => inflight.delete(id));
      inflight.set(id, job);
      return job;
    },
    async installed(id) {
      if (!isStoryId(id)) return null;
      const marker = await readMarker(id);
      return marker ? { version: marker.version, sha256: marker.sha256 } : null;
    },
  };
}
