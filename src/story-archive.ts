/**
 * A Story mode scenario as one download: an uncompressed tar of its folder (`story.json`, `NOTICE.md`, and its pictures), with nothing in it
 * the app would not read. The packs repository builds it (`src/story-archive-cli.ts`); `src/story-install.ts` checks it and unpacks it into
 * `data/stories/<id>/`. The same names and checks run both ways, so an archive that builds is one that installs.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { isStoryId, normalizeStory } from "./story.ts";
import type { StoryIndexEntry } from "./story-index.ts";
import { readTar, writeTar } from "./tar-store.ts";

/** Enough for every character in every emotion with blink and talking pictures, plus backgrounds and endings. */
export const MAX_STORY_FILES = 600;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_BYTES = 64 * 1024;
const MAX_STORY_JSON_BYTES = 1024 * 1024;

const ID = "[a-z0-9][a-z0-9_-]{0,47}";
const IMAGE = "\\.(?:webp|png|jpg|jpeg)";
const STEM = "(?:neutral|happy|shy|surprised|sad|angry|thinking)(?:-blink|-talk[1-3])?";
const IMAGE_NAME = new RegExp(`^(?:protagonist${IMAGE}|(?:backgrounds|endings|scenes)/${ID}${IMAGE}|sprites/${ID}/${STEM}${IMAGE})$`);
const TEXT_NAMES = new Set(["NOTICE.md", "credit.txt"]);

/** What a file in a story folder is, by its name: the scenario, a text file, a picture, or nothing the app reads (null). */
export function storyFileKind(name: string): "story" | "text" | "image" | null {
  if (name === "story.json") return "story";
  if (TEXT_NAMES.has(name)) return "text";
  return IMAGE_NAME.test(name) ? "image" : null;
}

function isImage(bytes: Buffer): boolean {
  const webp = bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  const png = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return webp || png || jpeg;
}

/** Checks a story's files as a set: every name one the app reads, every file what its name says, a story.json for this id, and its notice. */
export function checkStoryFiles(files: Map<string, Buffer>, id: string): { ok: true; title: string; subtitle: string; blurb: string } | { ok: false; reason: string } {
  if (!isStoryId(id)) return { ok: false, reason: `"${id}" is not a usable story name.` };
  if (files.size > MAX_STORY_FILES) return { ok: false, reason: `A story can hold at most ${MAX_STORY_FILES} files.` };
  for (const [name, bytes] of files) {
    const kind = storyFileKind(name);
    if (!kind) return { ok: false, reason: `${name} is not a file a story can have (story.json, NOTICE.md, credit.txt, protagonist, backgrounds/, endings/, scenes/, sprites/<character>/<emotion>).` };
    if (kind === "image" && (bytes.length > MAX_IMAGE_BYTES || !isImage(bytes))) return { ok: false, reason: `${name} is not a WebP, PNG or JPEG picture of at most 8 MB.` };
    if (kind === "text" && (bytes.length > MAX_TEXT_BYTES || !bytes.toString("utf8").trim())) return { ok: false, reason: `${name} must be a text file of at most 64 KB, and not empty.` };
  }
  const json = files.get("story.json");
  if (!json) return { ok: false, reason: "The story has no story.json." };
  if (!files.has("NOTICE.md")) return { ok: false, reason: "The story has no NOTICE.md (its terms), so it is not used." };
  if (json.length > MAX_STORY_JSON_BYTES) return { ok: false, reason: "story.json is larger than 1 MB." };
  let raw: unknown;
  try {
    raw = JSON.parse(json.toString("utf8"));
  } catch {
    return { ok: false, reason: "story.json is not JSON." };
  }
  const story = normalizeStory(raw, id);
  if (!story) return { ok: false, reason: `story.json is not a story with the id "${id}".` };
  return { ok: true, title: story.title, subtitle: story.subtitle ?? "", blurb: story.blurb ?? "" };
}

/** The files of a story folder, by archive name. Dotfiles (.DS_Store) are skipped; anything else the app would not read is refused by `checkStoryFiles`. */
async function readFolder(folder: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  async function walk(dir: string, prefix: string): Promise<void> {
    for (const ent of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (ent.name.startsWith(".")) continue;
      const name = prefix + ent.name;
      if (ent.isDirectory()) await walk(join(dir, ent.name), `${name}/`);
      else if (ent.isFile()) files.set(name, await readFile(join(dir, ent.name)));
      else files.set(name, Buffer.alloc(0)); // a link or a device: refused by name or content below
    }
  }
  await walk(folder, "");
  return files;
}

export type StoryArchiveBuild = { ok: true; archive: Buffer; files: number; filesBytes: number; title: string } | { ok: false; reason: string };

/** Packs a story folder for download. The folder's name need not be the id; the id is what story.json must say. */
export async function buildStoryArchive(folder: string, id: string): Promise<StoryArchiveBuild> {
  const files = await readFolder(folder);
  const checked = checkStoryFiles(files, id);
  if (!checked.ok) return checked;
  const names = [...files.keys()].sort();
  const written = writeTar(
    names.map((name) => ({ name, data: files.get(name)! })),
    { maxEntries: MAX_STORY_FILES },
  );
  if (!written.ok) return written;
  const filesBytes = [...files.values()].reduce((n, b) => n + b.length, 0);
  return { ok: true, archive: written.archive, files: files.size, filesBytes, title: checked.title };
}

/** Reads and checks an archive without writing anything. */
export function inspectStoryArchive(archive: Buffer, id: string): { ok: true; files: Map<string, Buffer>; title: string; subtitle: string; blurb: string } | { ok: false; reason: string } {
  const tar = readTar(archive, { maxEntries: MAX_STORY_FILES });
  if (!tar.ok) return tar;
  const checked = checkStoryFiles(tar.files, id);
  if (!checked.ok) return checked;
  return { ok: true, files: tar.files, title: checked.title, subtitle: checked.subtitle, blurb: checked.blurb };
}

/** Unpacks a checked archive into `dest` (which should be a new, empty folder). Nothing is written unless the whole archive checks out. */
export async function restoreStoryArchive(archive: Buffer, dest: string, id: string): Promise<{ ok: true; files: string[] } | { ok: false; reason: string }> {
  const inspected = inspectStoryArchive(archive, id);
  if (!inspected.ok) return inspected;
  const root = resolve(dest);
  for (const [name, bytes] of inspected.files) {
    const file = resolve(root, ...name.split("/"));
    const rel = relative(root, file);
    if (!rel || rel.startsWith("..") || rel.split(sep).includes("..")) return { ok: false, reason: `${name} would land outside the story's folder.` };
    await mkdir(resolve(file, ".."), { recursive: true });
    await writeFile(file, bytes);
  }
  return { ok: true, files: [...inspected.files.keys()].sort() };
}

/** The `stories.json` entry for an archive: the title, subtitle and blurb come from its story.json, the rest from the publisher. */
export function storyIndexEntryFor(
  archive: Buffer,
  id: string,
  meta: { version: string; url: string; notice?: string; credit?: string; aiMade?: boolean },
): { ok: true; entry: StoryIndexEntry } | { ok: false; reason: string } {
  const inspected = inspectStoryArchive(archive, id);
  if (!inspected.ok) return inspected;
  const filesBytes = [...inspected.files.values()].reduce((n, b) => n + b.length, 0);
  const entry: StoryIndexEntry = {
    id,
    title: inspected.title,
    version: meta.version,
    sizes: { archiveBytes: archive.length, filesBytes },
    hashes: { sha256: createHash("sha256").update(archive).digest("hex") },
    url: meta.url,
    files: inspected.files.size,
  };
  const oneLine = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max).trim();
  if (oneLine(inspected.subtitle, 160)) entry.subtitle = oneLine(inspected.subtitle, 160);
  if (oneLine(inspected.blurb, 600)) entry.blurb = oneLine(inspected.blurb, 600);
  if (meta.notice) entry.notice = meta.notice;
  if (meta.credit) entry.credit = meta.credit;
  if (typeof meta.aiMade === "boolean") entry.aiMade = meta.aiMade;
  return { ok: true, entry };
}
