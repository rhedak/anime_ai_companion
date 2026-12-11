/**
 * A frame pack is a folder of pictures she is shown with instead of the drawn avatar: `data/frames/<name>/`.
 * The file names say what each picture is, so there is no manifest to get wrong:
 *
 *   neutral.png          her face at rest (the only file that must exist)
 *   neutral-blink.png    eyes shut, for the blink
 *   neutral-talk1.png    mouth open a little; talk2, talk3 ... open wider. They play while she speaks.
 *   happy.png, happy-blink.png, happy-talk1.png ...   the same for any emotion in emotions.json
 *   wave-1.png, wave-2.png, cheer-1.png ...   the pictures she alternates while she makes that gesture (optional)
 *
 * An emotion without pictures falls back to neutral, a missing blink means no blink, and missing talk
 * frames mean the page only bobs her. Two optional text files describe where the pictures come from:
 * `credit.txt` (its first line is shown on the page the whole time the pack is on; any lines after it are the terms,
 * said in the chat when the pack is chosen or the page opens with it) and `NOTICE.md` (terms of use,
 * which `/frames` points to). A third, `look.txt`, says in plain words what she wears in these pictures, so she can describe herself: the pictures are
 * not hers to see otherwise. Its optional first line `character: <id>` names the character, whose shared description (build, age, face, hair colour)
 * is `characters/<id>.txt` beside the packs (first line the name, the rest the description; a line `default: <pack>` picks the outfit that stands for the character in the gallery), so several outfits of one character say the same things.
 * A pack of characters that belong to someone else needs both. PNG, WebP and JPEG are accepted; SVG is not, because an image the
 * server hands out must never be able to run script.
 */
import type { Dirent } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { GESTURES } from "../public/frames.js";

export interface PackEmotion {
  idle: string;
  blink?: string;
  /** Mouth-open frames, narrowest first. */
  talk: string[];
}

/** The loop of an activity (`activity-swimming-1.webp` …) and, when the pack has them, the same loop with her mouth open while she speaks (`activity-swimming-talk-1.webp` …). */
export interface PackActivity {
  loop: string[];
  talk: string[];
}

/** A character's shared description (characters/<id>.txt), as `readCharacter` reads it. */
export interface PackCharacter {
  id: string;
  name: string;
  text: string;
  defaultPack?: string;
  voice?: string;
  /** `activity: swimming = bikini` lines: the outfit (short name) that goes with an activity that has an animation, so she can suggest it before that outfit is on this computer. */
  activities?: Record<string, string>;
}

/** One layer of a 2.5D deformable WebGL2 rig (`rig/rig.json` inside a pack folder). */
export interface PackRigLayer {
  id: string;
  file: string;
  /** Resolved URL populated by `packInfo`. */
  url?: string;
  z: number;
  group: "body" | "head" | "eyes" | "iris" | "mouth" | "brow";
  depth: number;
  pivot: [number, number];
  clipTo?: string;
  spring?: { stiffness: number; damping: number; sway: number };
  hidden?: boolean;
}

/** Validated 2.5D rig manifest (`rig/rig.json` inside a pack folder). */
export interface PackRig {
  version: 1;
  width: number;
  height: number;
  headPivot: [number, number];
  /** Optional vertical UV offset applied to all head-attached layers to seat the head on the neck. */
  headOffsetY?: number;
  layers: PackRigLayer[];
}

export interface FramePack {
  name: string;
  emotions: Record<string, PackEmotion>;
  /** Pictures that alternate while she makes a gesture (`wave-1.png`, `wave-2.png`), in order; only gestures the app knows. */
  gestures: Record<string, string[]>;
  /** Looping pictures for an activity she is doing (`activity-<name>-<n>`, and `activity-<name>-talk-<n>` for while she speaks). */
  activities: Record<string, PackActivity>;
  /** Optional 2.5D WebGL2 deformable rig (`rig/rig.json` + layer WebPs in `rig/`). */
  rig?: PackRig;
  /** Every servable file by its name in the folder. Anything not in here is never sent. */
  files: Map<string, { path: string; mtimeMs: number }>;
  /** Things the user should know: odd sizes, files that were not understood, emotions that fall back. */
  notes: string[];
  /** The first line of credit.txt, shown wherever the pack is. */
  credit?: string;
  /** The rest of credit.txt: a short statement of the terms, said in the chat when the pack comes on. */
  terms?: string;
  /** look.txt: what she wears in these pictures, in the pack author's words. Told to her when the pack comes on. */
  look?: string;
  /** The `character: <id>` line of look.txt, and that character's name and shared description (characters/<id>.txt), when there is one. */
  character?: PackCharacter;
  /** What look.txt's `character:` line asked for, before the character file has been looked up. */
  characterId?: string;
}

export type PackResult = { ok: true; pack: FramePack } | { ok: false; reason: string };

/** What the page needs to show a pack. The urls carry the file's change time so a replaced picture is refetched. */
export interface PackInfo {
  name: string;
  /** The id of the character this outfit belongs to (look.txt's `character:` line), so the page can tell an outfit change from a change of character. */
  character?: string;
  credit?: string;
  terms?: string;
  emotions: Record<string, { idle: string; blink?: string; talk: string[] }>;
  gestures: Record<string, string[]>;
  /** Absent in a static copy made before activities existed. */
  activities?: Record<string, PackActivity>;
  /** Optional 2.5D WebGL2 rig manifest with resolved layer URLs. */
  rig?: PackRig;
}

export const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_CREDIT = 300;
const MAX_TERMS = 600;
const MAX_LOOK = 600;
const MAX_CHARACTER = 600;
const MAX_VOICE = 400;
const CHARACTER_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const CHARACTERS_DIR = "characters";
const MAX_FILES = 120;
const PACK_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/;
const POSE_FILE = /^([a-z][a-z0-9_]*)-(\d{1,2})\.(png|webp|jpe?g)$/i;
const ACTIVITY_FILE = /^activity-([a-z][a-z0-9_]{0,23})(-talk)?-(\d{1,2})\.(png|webp|jpe?g)$/i;
const FRAME_FILE = /^([a-z][a-z0-9_]*)(?:-(blink)|-talk(\d{1,2}))?\.(png|webp|jpe?g)$/i;

export const isPackName = (name: string): boolean => PACK_NAME.test(name) && !name.includes("..");

export const frameMime = (file: string): string =>
  /\.png$/i.test(file) ? "image/png" : /\.webp$/i.test(file) ? "image/webp" : "image/jpeg";

/** Gallery previews live here, next to the shipped packs (`packs/thumbs/<id>.webp`). It is not itself a pack. */
export const PACK_THUMBS_DIR = "thumbs";

async function hasNeutralFrame(folder: string): Promise<boolean> {
  for (const name of ["neutral.png", "neutral.webp", "neutral.jpg", "neutral.jpeg"]) {
    if (await stat(join(folder, name)).then(() => true).catch(() => false)) return true;
  }
  return false;
}

/** The packs in these folders (the user's own first, then the ones shipped with the app), by name. */
export async function listPacks(...dirs: string[]): Promise<string[]> {
  const names = new Set<string>();
  for (const dir of dirs) {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || !isPackName(e.name)) continue;
      // `packs/thumbs` holds one small preview per pack. A real pack of that name (it has a neutral picture) still counts.
      if ((e.name === PACK_THUMBS_DIR || e.name === CHARACTERS_DIR) && !(await hasNeutralFrame(join(dir, e.name)))) continue;
      names.add(e.name);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** A character's shared description from `characters/<id>.txt` in the first folder that has it: first line the name, the rest the text. Null when missing or too long. */
export async function readCharacter(dirs: string[], id: string): Promise<PackCharacter | undefined> {
  for (const dir of dirs) {
    const raw = await readFile(join(dir, CHARACTERS_DIR, `${id}.txt`), "utf8").catch(() => null);
    if (raw === null) continue;
    const lines = clean(raw).split(/\n/).map((l) => l.trim()).filter(Boolean);
    const [name, ...rest] = lines;
    // An optional line `default: <pack>` says which outfit stands for the character in the gallery; it is not part of her description.
    const defaultLine = rest.find((l) => /^default:\s*\S+$/i.test(l));
    // An optional line `voice: <how she speaks>` is her manner of speaking while the pack is on: it outranks the default persona (see src/persona.ts), not a custom one.
    const voiceLine = rest.find((l) => /^voice:\s*\S/i.test(l));
    const voice = voiceLine?.replace(/^voice:\s*/i, "");
    // Optional lines `activity: swimming = bikini`: an activity with an animation, and the outfit it is in.
    const activityLines = rest.filter((l) => /^activity:/i.test(l));
    const activities: Record<string, string> = {};
    for (const line of activityLines) {
      const m = /^activity:\s*([a-z][a-z0-9_]{0,23})\s*=\s*([a-z0-9][a-z0-9-]{0,39})\s*$/i.exec(line);
      if (m) activities[m[1].toLowerCase()] = m[2].toLowerCase();
    }
    const text = rest.filter((l) => l !== defaultLine && l !== voiceLine && !activityLines.includes(l)).join(" ");
    const defaultPack = defaultLine?.replace(/^default:\s*/i, "");
    if (name && name.length <= 60 && text && text.length <= MAX_CHARACTER) {
      return { id, name, text, defaultPack: defaultPack && isPackName(defaultPack) ? defaultPack : undefined, voice: voice && voice.length <= MAX_VOICE ? voice : undefined, ...(Object.keys(activities).length ? { activities } : {}) };
    }
    return undefined;
  }
  return undefined;
}

/** The activities a pack folder has pictures for (a loop frame `activity-<name>-N`), by name; a folder that is not there has none. Looks at the file names only. */
export async function packActivities(dirs: string[], name: string): Promise<string[]> {
  if (!isPackName(name)) return [];
  for (const dir of dirs) {
    const entries = await readdir(join(dir, name), { withFileTypes: true }).catch(() => null);
    if (!entries) continue;
    const found = new Set<string>();
    for (const e of entries) {
      const m = e.isFile() ? ACTIVITY_FILE.exec(e.name) : null;
      if (m && !m[2]) found.add(m[1].toLowerCase());
    }
    return [...found].sort();
  }
  return [];
}

/** Every character file (`characters/<id>.txt`) in these folders, by id: what the drawn character of that name is told about the activities her picture packs animate. */
export async function readCharacters(dirs: string[]): Promise<Record<string, PackCharacter>> {
  const out: Record<string, PackCharacter> = {};
  for (const dir of dirs) {
    for (const e of await readdir(join(dir, CHARACTERS_DIR), { withFileTypes: true }).catch(() => [])) {
      const id = /^([a-z0-9][a-z0-9-]{0,39})\.txt$/.exec(e.name)?.[1];
      if (!e.isFile() || !id || out[id]) continue;
      const who = await readCharacter(dirs, id);
      if (who) out[id] = who;
    }
  }
  return out;
}

/** Which character each pack belongs to (the `character:` line of its look.txt), for the gallery to group outfits. Packs without one are left out. */
export async function packCharacters(dirs: string[], names: string[]): Promise<Record<string, { id: string; name: string; default?: string }>> {
  const out: Record<string, { id: string; name: string; default?: string }> = {};
  for (const name of names) {
    if (!isPackName(name)) continue;
    for (const dir of dirs) {
      const raw = await readFile(join(dir, name, "look.txt"), "utf8").catch(() => null);
      if (raw === null) continue;
      const id = /^character:\s*(\S+)\s*$/i.exec(raw.split(/\r?\n/, 1)[0] ?? "")?.[1]?.toLowerCase();
      if (id && CHARACTER_ID.test(id)) {
        const who = await readCharacter(dirs, id);
        if (who) out[name] = { id, name: who.name, ...(who.defaultPack ? { default: who.defaultPack } : {}) };
      }
      break;
    }
  }
  return out;
}

/** Text for her prompt from a file the pack author wrote: control characters (except line ends) and her own tag brackets and markup are dropped. */
const clean = (raw: string): string => raw.replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, " ").replace(/[\[\]<>]/g, "");

/** Reads a pack's folder and works out which picture is which. Never throws for a bad folder. */
export async function readPack(dirs: string | string[], name: string, emotions: string[]): Promise<PackResult> {
  if (!isPackName(name)) return { ok: false, reason: `"${name}" is not a usable pack name (letters, digits, space, . _ -).` };
  // The first folder that holds a working pack of this name wins, so a half-made folder of the user's own
  // (just a base picture, say) does not hide a finished pack of the same name that ships with the app.
  let failure: PackResult | null = null;
  for (const dir of [dirs].flat()) {
    const result = await readPackIn(dir, name, emotions);
    if (result.ok) {
      const id = result.pack.characterId;
      if (id) result.pack.character = await readCharacter([dirs].flat(), id);
      return result;
    }
    if (result.reason !== MISSING) failure ??= result;
  }
  return failure ?? { ok: false, reason: `There is no pack called "${name}" in data/frames.` };
}

const MISSING = "no such folder";

async function readPackIn(dir: string, name: string, emotions: string[]): Promise<PackResult> {
  const folder = join(dir, name);
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => null);
  if (!entries) return { ok: false, reason: MISSING };

  const notes: string[] = [];
  const files = new Map<string, { path: string; mtimeMs: number }>();
  const found: Record<string, { idle?: string; blink?: string; talk: [number, string][] }> = {};
  const poses: Record<string, [number, string][]> = {};
  const acts: Record<string, { loop: [number, string][]; talk: [number, string][] }> = {};
  const sizes = new Map<string, string>();
  const ignored: string[] = [];

  const names = entries.filter((e) => e.isFile()).map((e) => e.name).sort();
  if (names.length > MAX_FILES) return { ok: false, reason: `Too many files in the pack (more than ${MAX_FILES}).` };
  for (const file of names) {
    const act = ACTIVITY_FILE.exec(file);
    if (act) {
      const path = join(folder, file);
      const info = await stat(path);
      if (info.size > MAX_FRAME_BYTES) {
        notes.push(`${file} is larger than ${MAX_FRAME_BYTES / 1024 / 1024} MB and was left out.`);
        continue;
      }
      const slot = (acts[act[1].toLowerCase()] ??= { loop: [], talk: [] });
      (act[2] ? slot.talk : slot.loop).push([Number(act[3]), file]);
      files.set(file, { path, mtimeMs: info.mtimeMs });
      const size = await imageSize(path);
      sizes.set(file, size ? `${size.width}×${size.height}` : "?");
      continue;
    }
    const pose = POSE_FILE.exec(file);
    const gesture = pose?.[1].toLowerCase();
    if (pose && gesture && gesture in GESTURES) {
      const path = join(folder, file);
      const info = await stat(path);
      if (info.size > MAX_FRAME_BYTES) {
        notes.push(`${file} is larger than ${MAX_FRAME_BYTES / 1024 / 1024} MB and was left out.`);
        continue;
      }
      (poses[gesture] ??= []).push([Number(pose[2]), file]);
      files.set(file, { path, mtimeMs: info.mtimeMs });
      const size = await imageSize(path);
      sizes.set(file, size ? `${size.width}×${size.height}` : "?");
      continue;
    }
    const m = FRAME_FILE.exec(file);
    const emotion = m?.[1].toLowerCase();
    if (!m || !emotion || !emotions.includes(emotion)) {
      if (!file.startsWith(".")) ignored.push(file);
      continue;
    }
    const path = join(folder, file);
    const info = await stat(path);
    if (info.size > MAX_FRAME_BYTES) {
      notes.push(`${file} is larger than ${MAX_FRAME_BYTES / 1024 / 1024} MB and was left out.`);
      continue;
    }
    const slot = (found[emotion] ??= { talk: [] });
    if (m[2]) slot.blink = file;
    else if (m[3]) slot.talk.push([Number(m[3]), file]);
    else slot.idle = file;
    files.set(file, { path, mtimeMs: info.mtimeMs });
    const size = await imageSize(path);
    sizes.set(file, size ? `${size.width}×${size.height}` : "?");
  }

  const result: Record<string, PackEmotion> = {};
  for (const [emotion, slot] of Object.entries(found)) {
    if (!slot.idle) {
      notes.push(`${emotion} has no ${emotion}.png, so its other pictures are not used.`);
      for (const f of [slot.blink, ...slot.talk.map(([, f]) => f)]) if (f) files.delete(f);
      continue;
    }
    result[emotion] = { idle: slot.idle, blink: slot.blink, talk: slot.talk.sort((a, b) => a[0] - b[0]).map(([, f]) => f) };
  }
  if (!result.neutral) return { ok: false, reason: `the pack "${name}" needs a neutral.png (her face at rest).` };

  const reference = sizes.get(result.neutral.idle);
  const odd = [...files.keys()].filter((f) => sizes.get(f) !== reference);
  if (odd.length) {
    notes.push(
      `Pictures of a different size than neutral.png (${reference}) will jump when they swap: ` +
        odd.map((f) => `${f} (${sizes.get(f)})`).join(", ") + ".",
    );
  }
  const gestures: Record<string, string[]> = {};
  for (const [gesture, list] of Object.entries(poses)) gestures[gesture] = list.sort((a, b) => a[0] - b[0]).map(([, f]) => f);
  const activities: Record<string, PackActivity> = {};
  const inOrder = (list: [number, string][]) => list.sort((a, b) => a[0] - b[0]).map(([, f]) => f);
  for (const [activity, slot] of Object.entries(acts).sort(([a], [b]) => a.localeCompare(b))) {
    if (!slot.loop.length) {
      notes.push(`activity-${activity}-talk has no activity-${activity}-1, so its pictures are not used.`);
      for (const [, f] of slot.talk) files.delete(f);
      continue;
    }
    activities[activity] = { loop: inOrder(slot.loop), talk: inOrder(slot.talk) };
  }
  const plain = emotions.filter((e) => !result[e]);
  if (plain.length) notes.push(`No pictures for ${plain.join(", ")}: she shows neutral for those.`);
  const known = new Set(["credit.txt", "NOTICE.md", "look.txt", "PROCESS.md"]);
  const unused = ignored.filter((f) => !known.has(f));
  if (unused.length) notes.push(`Not used (the name is not <emotion>[-blink|-talkN], <gesture>-N or activity-<name>[-talk]-N, as .png/.webp/.jpg): ${unused.join(", ")}.`);
  const lines = (await readFile(join(folder, "credit.txt"), "utf8").catch(() => ""))
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u0000-\u001f\u007f]+/g, " ").trim())
    .filter(Boolean);
  const credit = lines[0] ?? "";
  const terms = lines.slice(1).join(" ");
  if (credit.length > MAX_CREDIT) notes.push(`credit.txt is longer than ${MAX_CREDIT} characters and was not used.`);
  if (terms.length > MAX_TERMS) notes.push(`The terms in credit.txt (after its first line) are longer than ${MAX_TERMS} characters and were not used.`);
  if (names.includes("NOTICE.md")) notes.push(`This pack comes with terms of use: read the NOTICE.md in the pack's folder (${basename(folder)}, in data/frames or the app's packs folder) before you use or share it.`);
  const usable = credit && credit.length <= MAX_CREDIT;
  const lookRaw = clean(await readFile(join(folder, "look.txt"), "utf8").catch(() => ""));
  const lookLines = lookRaw.split(/\n/).map((l) => l.trim());
  const named = /^character:\s*(\S+)\s*$/i.exec(lookLines[0] ?? "");
  const characterId = named && CHARACTER_ID.test(named[1].toLowerCase()) ? named[1].toLowerCase() : undefined;
  const lookText = (named ? lookLines.slice(1) : lookLines).filter(Boolean).join(" ");
  if (lookText.length > MAX_LOOK) notes.push(`look.txt is longer than ${MAX_LOOK} characters and was not used.`);
  const rig = await readRig(folder, files, notes);
  return {
    ok: true,
    pack: {
      name,
      emotions: result,
      gestures,
      activities,
      ...(rig ? { rig } : {}),
      files,
      notes,
      credit: usable ? credit : undefined,
      terms: usable && terms && terms.length <= MAX_TERMS ? terms : undefined,
      look: lookText && lookText.length <= MAX_LOOK ? lookText : undefined,
      characterId,
    },
  };
}

const RIG_GROUPS = new Set(["body", "head", "eyes", "iris", "mouth", "brow"]);
const RIG_ID = /^[a-z0-9_]{1,40}$/;
const RIG_FILE = /^[a-z0-9_-]{1,40}\.(webp|png|jpe?g)$/i;
const MAX_RIG_JSON = 64 * 1024;
const MAX_RIG_LAYERS = 40;

const num = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;

const pair = (v: unknown, min: number, max: number): [number, number] | null => {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const a = num(v[0], min, max), b = num(v[1], min, max);
  return a !== null && b !== null ? [a, b] : null;
};

/** Reads and strictly validates `<folder>/rig/rig.json` and registers its layer images in `files` under `rig-<file>`. */
async function readRig(folder: string, files: Map<string, { path: string; mtimeMs: number }>, notes: string[]): Promise<PackRig | undefined> {
  const rigDir = join(folder, "rig");
  const jsonPath = join(rigDir, "rig.json");
  const st = await stat(jsonPath).catch(() => null);
  if (!st || !st.isFile() || st.size > MAX_RIG_JSON) return undefined;
  let raw: any;
  try {
    raw = JSON.parse(await readFile(jsonPath, "utf8"));
  } catch {
    notes.push("rig/rig.json could not be parsed and was ignored.");
    return undefined;
  }
  if (!raw || typeof raw !== "object" || raw.version !== 1) return undefined;
  const width = num(raw.width, 64, 4096);
  const height = num(raw.height, 64, 4096);
  const headPivot = pair(raw.headPivot, 0, 1);
  if (!width || !height || !headPivot || !Array.isArray(raw.layers) || raw.layers.length === 0 || raw.layers.length > MAX_RIG_LAYERS) {
    notes.push("rig/rig.json has invalid dimensions or layers and was ignored.");
    return undefined;
  }
  const layers: PackRigLayer[] = [];
  const seenIds = new Set<string>();
  const stagedFiles: [string, { path: string; mtimeMs: number }][] = [];
  for (const item of raw.layers) {
    if (!item || typeof item !== "object") continue;
    const id = typeof item.id === "string" && RIG_ID.test(item.id) ? item.id : null;
    const file = typeof item.file === "string" && RIG_FILE.test(item.file) ? item.file : null;
    const z = num(item.z, -100, 1000);
    const group = typeof item.group === "string" && RIG_GROUPS.has(item.group) ? (item.group as PackRigLayer["group"]) : null;
    const depth = num(item.depth, -2, 2);
    const pivot = pair(item.pivot, 0, 1);
    if (!id || seenIds.has(id) || !file || z === null || !group || depth === null || !pivot) return undefined;
    const filePath = join(rigDir, file);
    const info = await stat(filePath).catch(() => null);
    if (!info || !info.isFile() || info.size > MAX_FRAME_BYTES) return undefined;
    seenIds.add(id);
    const key = `rig-${file}`;
    stagedFiles.push([key, { path: filePath, mtimeMs: info.mtimeMs }]);
    const clipTo = typeof item.clipTo === "string" && RIG_ID.test(item.clipTo) ? item.clipTo : undefined;
    let spring: PackRigLayer["spring"];
    if (item.spring && typeof item.spring === "object") {
      const stiffness = num(item.spring.stiffness, 1, 200);
      const damping = num(item.spring.damping, 0.1, 0.999);
      const sway = num(item.spring.sway, 0, 5);
      if (stiffness !== null && damping !== null && sway !== null) spring = { stiffness, damping, sway };
    }
    layers.push({ id, file: key, z, group, depth, pivot, ...(clipTo ? { clipTo } : {}), ...(spring ? { spring } : {}), ...(item.hidden ? { hidden: true } : {}) });
  }
  const headOffsetY = num(raw.headOffsetY, -0.1, 0.1);
  if (!layers.length) return undefined;
  for (const [k, v] of stagedFiles) files.set(k, v);
  return { version: 1, width, height, headPivot, ...(headOffsetY !== null ? { headOffsetY } : {}), layers };
}

export function packInfo(pack: FramePack, staticBase?: string): PackInfo {
  // The app serves the pictures itself, with the change time in the url; a static copy (the browser demo) has them in a folder, by a relative path.
  const url = (file: string) =>
    staticBase === undefined
      ? `/frames/${encodeURIComponent(pack.name)}/${encodeURIComponent(file)}?v=${Math.floor(pack.files.get(file)?.mtimeMs ?? 0)}`
      : `${staticBase}${encodeURIComponent(file)}`;
  const emotions: PackInfo["emotions"] = {};
  for (const [emotion, e] of Object.entries(pack.emotions)) {
    emotions[emotion] = { idle: url(e.idle), blink: e.blink && url(e.blink), talk: e.talk.map(url) };
  }
  const gestures = Object.fromEntries(Object.entries(pack.gestures).map(([name, list]) => [name, list.map(url)]));
  const activities = Object.fromEntries(Object.entries(pack.activities).map(([name, a]) => [name, { loop: a.loop.map(url), talk: a.talk.map(url) }]));
  const rig = pack.rig
    ? { ...pack.rig, layers: pack.rig.layers.map((l) => ({ ...l, url: url(l.file) })) }
    : undefined;
  return { name: pack.name, character: pack.character?.id, credit: pack.credit, terms: pack.terms, emotions, gestures, activities, ...(rig ? { rig } : {}) };
}

/** What to tell the model about gestures while this pack is on: which ones show a picture, and that the rest change nothing. */
export function gestureNote(pack: FramePack | null): string {
  const have = Object.keys(pack?.gestures ?? {});
  return have.length ? `Of the gestures, only ${have.join(" and ")} show a picture; the others change nothing.` : "Gestures change nothing either.";
}

/**
 * What she is told when a pack comes on, and at the start of a new conversation while one is on: that her look is fixed, what it is (look.txt),
 * and which gestures work. Without the description she would go on describing the drawn character.
 */
/** One character's packs, for `/frames`: the ones on this computer and the ones the pack list offers. `who` is absent for packs of nobody in particular. */
export interface PackGroup {
  who?: { id: string; name: string };
  here: string[];
  offered: string[];
}

/** The packs grouped by character (alphabetically by her name, packs of nobody last), as the gallery groups them. */
export function groupPacks(installed: string[], characters: Record<string, { id: string; name: string }>, offered: { id: string; character?: { id: string; name: string } }[]): PackGroup[] {
  const groups = new Map<string, PackGroup>();
  const slot = (who: { id: string; name: string } | undefined): PackGroup => {
    const key = who ? `c:${who.id}` : "other";
    if (!groups.has(key)) groups.set(key, { ...(who ? { who } : {}), here: [], offered: [] });
    return groups.get(key)!;
  };
  for (const name of installed) slot(characters[name]).here.push(name);
  for (const pack of offered) slot(pack.character).offered.push(pack.id);
  return [...groups.values()].sort((a, b) => (a.who ? 0 : 1) - (b.who ? 0 : 1) || (a.who?.name ?? "").localeCompare(b.who?.name ?? ""));
}

/** An outfit of the character a pack belongs to, as she is told about it: its short name, and whether its pictures are on this computer. */
export interface Outfit {
  pack: string;
  name: string;
  here: boolean;
  /** The pack list has newer files for this outfit, which is on this computer. */
  update?: boolean;
}

/** A pack's outfit name as she writes it in `[outfit …]`: its folder name without the character in front ("franzi-casual" is "casual"). */
export function outfitName(pack: string, characterId: string): string {
  const lower = pack.toLowerCase();
  return lower.startsWith(`${characterId}-`) ? lower.slice(characterId.length + 1) : lower;
}

/** Where to read how to make activities: the documentation page she points the user to when asked. */
export const ACTIVITY_DOCS = "https://rhedak.github.io/anime_ai_companion/picture-packs.html#activities";

/**
 * The activities that have an animation, with the outfit each is in: the ones the character's outfits on this computer have pictures for and the ones the character file names
 * (`known`, which the server works out; without it just the character file), and the ones this pack has pictures for, which win.
 */
export function animatedActivities(pack: FramePack, known?: Record<string, string>): Record<string, string> {
  const id = pack.character?.id ?? "";
  const out: Record<string, string> = { ...(known ?? pack.character?.activities ?? {}) };
  for (const name of Object.keys(pack.activities)) out[name] = outfitName(pack.name, id);
  return out;
}

const ACTIVITY_HELP = ` If the user asks how to add their own activities, tell them it is explained in the documentation (${ACTIVITY_DOCS}).`;

/** What she is told about activities while a pack is on (the animated ones are suggested first; any other activity still works, without an animation). */
export function activityNote(pack: FramePack, known?: Record<string, string>): string {
  const animated = Object.entries(animatedActivities(pack, known));
  const mine = pack.character ? outfitName(pack.name, pack.character.id) : "";
  const list = animated.map(([name, outfit]) => (outfit === mine || !pack.character ? name : `${name} (in the ${outfit} outfit)`)).join(", ");
  return (
    " You can do an activity with the user (cooking, a walk, swimming, anything that fits): write [activity <word>] in the very reply in which you start it, one lower-case word such as swimming. It starts at once when the user asks for one (\"let's go swimming\") or agrees to your suggestion: do not announce that you will start or change first and wait for another yes, because without the tag nothing happens (no outfit change, no animation)." +
    " Describe what you are doing in your own words while it lasts, and write [activity end] when the user says they are done or wants something else. The tag is invisible to the user." +
    (animated.length
      ? ` These have an animation, so prefer suggesting one of them when the conversation fits (for example the user wants to do something with water): ${list}.${pack.character ? " Starting one puts you into its outfit if you wear another; the user is asked first if that outfit is not on this computer." : ""} Any other activity works too, with a fitting emotion instead of an animation.`
      : " None of them has an animation with these pictures: pick an emotion that fits instead.") +
    ACTIVITY_HELP
  );
}

/** What the drawn character is told about activities when her picture packs animate some (`activities`: name to outfit): she can do any, and for those the app offers the pack. Empty when none is. */
export function drawnActivityNote(activities: Record<string, string> | undefined): string {
  const animated = Object.entries(activities ?? {});
  if (!animated.length) return "";
  const list = animated.map(([name, outfit]) => `${name} (in the ${outfit} picture pack)`).join(", ");
  return (
    " You can do an activity with the user (cooking, a walk, swimming, anything that fits): write [activity <word>] in the very reply in which you start it, one lower-case word such as swimming. It starts at once when the user asks for one or agrees to your suggestion; write [activity end] when they are done. " +
    `You have no animation for it while you are drawn, but your picture packs have one for ${list}: prefer suggesting those when the conversation fits, and the app then asks the user whether to switch to the pack.` +
    ACTIVITY_HELP
  );
}

export function packNote(pack: FramePack, outfits: Outfit[] = [], name: string = pack.character?.name ?? "", activities?: Record<string, string>): string {
  // `name` is what she is called now: the character's own name, or the one the user gave her (which wins, see herName in server.ts).
  const who = pack.character ? `You are ${name}. ${pack.character.text} ` : "";
  const look = who || pack.look ? ` The pictures show you like this: ${who}${pack.look ?? ""} Describe yourself that way, not as the drawn character you were before. If a picture of you is attached, it is how you look now.` : "";
  const wear =
    outfits.length > 1
      ? ` You can change into another of your outfits by writing [outfit <name>] in a reply when you decide to (or the user asks you to): ${outfits
          .map((o) => (o.pack === pack.name ? `${o.name} (you wear this now)` : o.here ? (o.update ? `${o.name} (a newer version is available, the user is asked when you change into it)` : o.name) : `${o.name} (not on this computer yet: write the tag anyway, because that is how the user is asked; they decide whether it is downloaded, and you stay in your current outfit until they agree)`))
          .join(", ")}. The tag is invisible to the user; change only when it fits the conversation, not in every reply.`
      : "";
  // A character with a voice: she speaks as that character while these pictures are on, instead of in her usual manner (the tags and rules stay).
  const voice = pack.character?.voice
    ? ` Speak as ${name} from now on, in her own voice: ${pack.character.voice} This replaces your usual manner of speaking for as long as these pictures are on; the emotion tags and every other rule stay.`
    : "";
  return (
    "The user switched you to a fixed set of pictures: your look cannot change now, so [avatar ...] tags do nothing." +
    look +
    voice +
    " " +
    gestureNote(pack) +
    " Your emotions and talking still drive which picture is shown." +
    wear +
    activityNote(pack, activities)
  );
}

/** Width and height from the first bytes of a PNG, WebP or JPEG; null for anything else. */
export async function imageSize(path: string): Promise<{ width: number; height: number } | null> {
  const handle = await open(path, "r").catch(() => null);
  if (!handle) return null;
  try {
    const head = Buffer.alloc(65536);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return sizeOf(head.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

export function sizeOf(b: Buffer): { width: number; height: number } | null {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString("ascii", 12, 16) === "IHDR") {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length >= 30 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const kind = b.toString("ascii", 12, 16);
    if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    return null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}
