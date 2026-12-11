/**
 * `stories.json`: the Story mode scenarios that live outside the app (the packs repository's site, beside its pack list `index.json`).
 * `src/story-install.ts` downloads an entry's archive, checks its size and `hashes.sha256`, and unpacks it into `data/stories/<id>/`.
 * A separate list from the packs' one on purpose: the app's pack list refuses fields it does not know, so an older app would reject a list
 * that mixed the two.
 */
import { isRemoteUrl, type PackIndexOptions } from "./pack-index.ts";
import { isStoryId } from "./story.ts";

export const STORY_INDEX_FORMAT = 1;

export const STORY_INDEX_ENTRY_REQUIRED = ["id", "title", "version", "sizes", "hashes", "url"] as const;
export const STORY_INDEX_ENTRY_OPTIONAL = ["subtitle", "blurb", "notice", "credit", "aiMade", "files"] as const;
const ENTRY_KEYS: readonly string[] = [...STORY_INDEX_ENTRY_REQUIRED, ...STORY_INDEX_ENTRY_OPTIONAL];

const VERSION = /^[0-9]+(\.[0-9]+){0,2}$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** A story archive is text and a few dozen pictures: far under the tar reader's own 80 MB cap. */
export const MAX_STORY_ARCHIVE_BYTES = 80 * 1024 * 1024;
const MAX_STORIES = 200;

export interface StoryIndexEntry {
  /** The folder it installs as, under `data/stories/`; also the `id` inside its story.json. */
  id: string;
  title: string;
  /** The story's own version (`1`, `1.2.3`). It changes when the archive changes. */
  version: string;
  subtitle?: string;
  blurb?: string;
  /** What the player should know before downloading: whose characters these are, who it is (not) affiliated with. */
  notice?: string;
  credit?: string;
  /** True when its pictures were made with an image model. */
  aiMade?: boolean;
  /** How many files the archive holds. */
  files?: number;
  sizes: { archiveBytes: number; filesBytes?: number };
  hashes: { sha256: string };
  /** https URL of the archive (a GitHub Release asset). */
  url: string;
}

export interface StoryIndex {
  format: typeof STORY_INDEX_FORMAT;
  stories: StoryIndexEntry[];
}

export type StoryIndexResult = { ok: true; index: StoryIndex } | { ok: false; reason: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const plain = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length >= 1 && v.length <= max && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v);
const whole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

function parseEntry(value: unknown, i: number, options?: PackIndexOptions): StoryIndexEntry | string {
  const where = `stories[${i}]`;
  if (!isRecord(value)) return `${where} must be an object.`;
  const extra = Object.keys(value).find((k) => !ENTRY_KEYS.includes(k));
  if (extra) return `${where}.${extra} is not a field of the story list.`;
  for (const key of STORY_INDEX_ENTRY_REQUIRED) if (!(key in value)) return `${where} needs ${key}.`;
  if (typeof value.id !== "string" || !isStoryId(value.id)) return `${where}.id must be a story folder name (lowercase letters, digits, _ and -).`;
  if (!plain(value.title, 120)) return `${where}.title must be 1 to 120 characters.`;
  if (typeof value.version !== "string" || !VERSION.test(value.version)) return `${where}.version must look like 1 or 1.2.3.`;
  if (!isRemoteUrl(value.url, options)) return `${where}.url must be an https address, with no password in it.`;
  const sizes = value.sizes;
  if (!isRecord(sizes) || Object.keys(sizes).some((k) => k !== "archiveBytes" && k !== "filesBytes")) return `${where}.sizes must be { archiveBytes, filesBytes? }.`;
  if (!whole(sizes.archiveBytes, 1, MAX_STORY_ARCHIVE_BYTES)) return `${where}.sizes.archiveBytes must be the archive's size in bytes (at most 80 MB).`;
  if ("filesBytes" in sizes && !whole(sizes.filesBytes, 1, MAX_STORY_ARCHIVE_BYTES)) return `${where}.sizes.filesBytes must be a size in bytes.`;
  const hashes = value.hashes;
  if (!isRecord(hashes) || Object.keys(hashes).some((k) => k !== "sha256") || typeof hashes.sha256 !== "string" || !SHA256.test(hashes.sha256)) {
    return `${where}.hashes.sha256 must be 64 lowercase hex characters.`;
  }
  if ("subtitle" in value && !plain(value.subtitle, 160)) return `${where}.subtitle must be 1 to 160 characters.`;
  if ("blurb" in value && !plain(value.blurb, 600)) return `${where}.blurb must be 1 to 600 characters.`;
  if ("notice" in value && !plain(value.notice, 400)) return `${where}.notice must be 1 to 400 characters.`;
  if ("credit" in value && !plain(value.credit, 300)) return `${where}.credit must be 1 to 300 characters.`;
  if ("aiMade" in value && typeof value.aiMade !== "boolean") return `${where}.aiMade must be true or false.`;
  if ("files" in value && !whole(value.files, 1, 10_000)) return `${where}.files must be a whole number.`;
  const entry: StoryIndexEntry = {
    id: value.id,
    title: value.title,
    version: value.version,
    sizes: { archiveBytes: sizes.archiveBytes as number, ...(typeof sizes.filesBytes === "number" ? { filesBytes: sizes.filesBytes } : {}) },
    hashes: { sha256: hashes.sha256 },
    url: value.url,
  };
  for (const key of ["subtitle", "blurb", "notice", "credit"] as const) if (typeof value[key] === "string") entry[key] = value[key] as string;
  if (typeof value.aiMade === "boolean") entry.aiMade = value.aiMade;
  if (typeof value.files === "number") entry.files = value.files;
  return entry;
}

/** Checks a parsed `stories.json`. Never throws. */
export function parseStoryIndex(value: unknown, options?: PackIndexOptions): StoryIndexResult {
  if (!isRecord(value)) return { ok: false, reason: "The story list must be a JSON object." };
  const extra = Object.keys(value).find((k) => k !== "format" && k !== "stories");
  if (extra) return { ok: false, reason: `${extra} is not a field of the story list.` };
  if (value.format !== STORY_INDEX_FORMAT) return { ok: false, reason: `The story list format must be ${STORY_INDEX_FORMAT}.` };
  if (!Array.isArray(value.stories)) return { ok: false, reason: "The story list needs a stories list." };
  if (value.stories.length > MAX_STORIES) return { ok: false, reason: `The story list has more than ${MAX_STORIES} stories.` };
  const stories: StoryIndexEntry[] = [];
  for (let i = 0; i < value.stories.length; i++) {
    const entry = parseEntry(value.stories[i], i, options);
    if (typeof entry === "string") return { ok: false, reason: entry };
    if (stories.some((s) => s.id === entry.id)) return { ok: false, reason: `The story list names "${entry.id}" twice.` };
    stories.push(entry);
  }
  return { ok: true, index: { format: STORY_INDEX_FORMAT, stories } };
}
