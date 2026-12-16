import fs from "node:fs";
import path from "node:path";
import {
  canCarry,
  carriedStart,
  carriedValues,
  carryOverOf,
  conditionHolds as sharedConditionHolds,
  openBranches as sharedOpenBranches,
  whenLabel as sharedWhenLabel,
  type StoryCarried,
  type StoryCarryOver,
} from "../public/story-rules.js";

export type { StoryCarried, StoryCarryOver };

export type StorySlot = "left" | "center" | "right";
export type StoryEmotion = "neutral" | "happy" | "shy" | "surprised" | "sad" | "angry" | "thinking";

const VALID_EMOTIONS = new Set<StoryEmotion>(["neutral", "happy", "shy", "surprised", "sad", "angry", "thinking"]);
const SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const BG_EXTS = [".webp", ".png", ".jpg", ".jpeg"] as const;

export interface StoryCharacter {
  id: string;
  name: string;
  pack: string;
  role: string;
  age: number;
  personality: string;
  voice: string;
  /** How high Story mode's read-aloud voice speaks them, 0.5 to 1.5 (1 is the voice's own). */
  speechPitch?: number;
}

export interface StoryCastMember {
  id: string;
  slot: StorySlot;
  emotion: StoryEmotion;
  /** Another picture folder under sprites/ for this scene (an outfit); the character's own folder when it is not there. */
  look?: string;
}

/**
 * When a choice or an anytime ending is open. Everything listed must hold: every flag in `flags`, none in `notFlags`, at least one of
 * `anyFlags`, and each character's affection at least `minAffection` (and at most `maxAffection`).
 */
export interface StoryCondition {
  flags?: string[];
  notFlags?: string[];
  anyFlags?: string[];
  minAffection?: Record<string, number>;
  maxAffection?: Record<string, number>;
}

export interface StoryBranch {
  intent: string;
  nextBeat: string;
  affection?: Record<string, number>;
  setFlags?: string[];
  requires?: StoryCondition;
  /** The button text when the story is played without a brain (the browser demo). */
  label?: string;
  /** Played without a brain: the paragraph that answers the choice where it was made, before the next scene. A brain writes its own. */
  reply?: string;
}

/**
 * A beat written out for playing without a brain: the scene's text, who says it, variants for flags and affection (the first that holds
 * replaces the text), and `also`: lines added to whichever text is shown, one for each condition that holds.
 */
export interface StoryScript {
  speaker?: string;
  emotion?: StoryEmotion;
  text: string;
  variants?: Array<{ requires?: StoryCondition; speaker?: string; emotion?: StoryEmotion; text: string }>;
  also?: Array<{ requires?: StoryCondition; before?: boolean; text: string }>;
}

/** A scene's own picture, `scenes/<id>`, with others for the routes where it would be wrong. An empty id is no picture. */
export interface StoryArt {
  id: string;
  variants?: Array<{ requires?: StoryCondition; id: string }>;
}

/** An ending the story can reach from any beat, when the player does what `when` describes. */
export interface StoryAnytimeEnding {
  beat: string;
  when: string;
  requires?: StoryCondition;
}

export interface StoryBeat {
  id: string;
  day: number;
  /** What the page shows instead of "Day N" (a date, a term, a chapter). */
  when?: string;
  timeOfDay: string;
  locationId: string;
  cast: StoryCastMember[];
  summary: string;
  direction: string;
  ending?: { id: string; title: string };
  branches: StoryBranch[];
  script?: StoryScript;
  art?: StoryArt;
}

export interface StoryManifest {
  format: 1;
  id: string;
  title: string;
  subtitle?: string;
  blurb: string;
  /** How the brain is told what it is narrating ("an interactive Japanese visual novel" unless the story says otherwise). */
  medium: string;
  /** The story's own rules for the brain (tone, ages, what to keep to), added to its prompt as they are. */
  rules: string[];
  /** What the page calls the per-character value (affection, trust, friendship). */
  affectionLabel: string;
  /** False keeps the "design your own in Work mode" suggestion away from this story. */
  workModeHandoff: boolean;
  setting: {
    town: string;
    university: string;
    season: string;
    genre: string;
    crucible: string;
  };
  protagonist: {
    defaultName: string;
    /** The player cannot rename the protagonist. */
    fixedName: boolean;
    pack: string;
    age: number;
    bio: string;
  };
  characters: StoryCharacter[];
  relationship: string;
  locations: Record<string, { name: string; bg?: string; placeholderGradient?: string }>;
  startBeat: string;
  maxImprovTurns: number;
  divergenceThreshold: number;
  /** Flags the brain may set by itself, besides the ones a choice sets. */
  flags: string[];
  anytimeEndings: StoryAnytimeEnding[];
  beats: StoryBeat[];
  /** The story this one continues, and how a new game starts from a finished save of it (`carryOverOf` in `public/story-rules.js`). */
  carryOver: StoryCarryOver | null;
}

export interface StoryTurnEntry {
  role: "player" | "story";
  speaker: string;
  speakerName: string;
  emotion: StoryEmotion;
  text: string;
  beatId: string;
  day: number;
  /** Missing in saves from before it existed: then the page says "Day N". */
  when?: string;
  timeOfDay: string;
  locationName: string;
  timestamp: number;
}

export interface StorySaveState {
  storyId: string;
  protagonistName: string;
  beatId: string;
  day: number;
  when?: string;
  timeOfDay: string;
  locationId: string;
  locationName: string;
  bg: string | null;
  cast: StoryCastMember[];
  speaker: string;
  speakerName: string;
  emotion: StoryEmotion;
  affection: Record<string, number>;
  flags: string[];
  improvTurns: number;
  divergenceScore: number;
  suggestWorkMode: boolean;
  ending: { id: string; title: string } | null;
  /** For a story that continues another: what this game started from. */
  carried?: StoryCarried;
  turns: StoryTurnEntry[];
  updatedAt: number;
}

export interface StorySaveSlotSummary {
  slot: string;
  label: string;
  protagonistName: string;
  day: number;
  when: string;
  timeOfDay: string;
  locationName: string;
  beatId: string;
  ending: { id: string; title: string } | null;
  updatedAt: number;
}

export interface StoryCatalogItem {
  id: string;
  title: string;
  subtitle?: string;
  blurb: string;
  defaultProtagonistName: string;
  fixedProtagonistName: boolean;
  protagonistPack: string;
  characters: Array<{ id: string; name: string; pack: string; role: string }>;
  source: "bundled" | "user";
  hasAutoSave: boolean;
  autoSaveSummary: StorySaveSlotSummary | null;
  slots: StorySaveSlotSummary[];
  coverBg: string | null;
  /** For a story that continues another: the question a new game asks, fresh or from one of these finished saves. */
  carryOver?: { fromTitle: string; freshLabel: string; freshEnding: string; freshAffection: Record<string, number>; saves: StoryCarrySave[] };
}

/** A finished save of the earlier story that a new game of the continuing one may start from. */
export interface StoryCarrySave {
  /** Its file in the earlier story's saves: `auto`, a slot, or `finished-<ending>`. */
  key: string;
  protagonistName: string;
  ending: { id: string; title: string };
  affection: Record<string, number>;
  updatedAt: number;
}

export interface StoryTagUpdate {
  beat?: string;
  /** 1-based number of the open choice the brain followed (`choice=2`). */
  choice?: number;
  speaker?: string;
  emotion?: StoryEmotion;
  bg?: string | null;
  affection: Record<string, number>;
  flags: string[];
  improv: boolean;
  diverge: boolean;
  ending?: string;
}

export function isStoryId(id: string): boolean {
  return typeof id === "string" && SAFE_ID.test(id);
}

export function cleanProtagonistName(raw: unknown, fallback = "Ren"): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/\s+/g, " ").trim();
  return /^[\p{L}\p{N} .'’_-]{1,24}$/u.test(cleaned) && /[\p{L}\p{N}]/u.test(cleaned) ? cleaned : fallback;
}

/** Keys the `[story …]` tag uses itself, so no character can have one as an id. */
const RESERVED_IDS = new Set(["beat", "choice", "speaker", "emotion", "bg", "improv", "diverge", "ending", "flag", "flags", "narrator", "protagonist"]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const num = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const records = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const flagList = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((f): f is string => typeof f === "string").map((f) => f.trim().toLowerCase()).filter((f) => SAFE_ID.test(f)))] : [];
/** Numbers per character id, each kept within -limit..limit. */
const numbers = (v: unknown, limit: number): Record<string, number> | undefined => {
  if (!isRecord(v)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) {
    if (SAFE_ID.test(k) && typeof n === "number" && Number.isFinite(n)) out[k] = Math.max(-limit, Math.min(limit, Math.round(n)));
  }
  return out;
};

function normalizeCondition(v: unknown): StoryCondition | undefined {
  if (!isRecord(v)) return undefined;
  const cond: StoryCondition = {};
  for (const key of ["flags", "notFlags", "anyFlags"] as const) {
    const list = flagList(v[key]);
    if (list.length) cond[key] = list;
  }
  for (const key of ["minAffection", "maxAffection"] as const) {
    const values = numbers(v[key], 1000);
    if (values && Object.keys(values).length) cond[key] = values;
  }
  return Object.keys(cond).length ? cond : undefined;
}

function normalizeScript(v: unknown): StoryScript | undefined {
  if (!isRecord(v)) return undefined;
  const emotion = (e: unknown) => (VALID_EMOTIONS.has(e as StoryEmotion) ? (e as StoryEmotion) : undefined);
  const speaker = (x: unknown) => (SAFE_ID.test(str(x)) ? str(x) : undefined);
  const variants = records(v.variants)
    .filter((x) => str(x.text).trim())
    .map((x) => ({ requires: normalizeCondition(x.requires), speaker: speaker(x.speaker), emotion: emotion(x.emotion), text: str(x.text) }));
  const also = records(v.also)
    .filter((x) => str(x.text).trim())
    .map((x) => ({ requires: normalizeCondition(x.requires), before: x.before === true || undefined, text: str(x.text) }));
  if (!str(v.text).trim()) return undefined;
  return {
    speaker: speaker(v.speaker),
    emotion: emotion(v.emotion),
    text: str(v.text),
    variants: variants.length ? variants : undefined,
    also: also.length ? also : undefined,
  };
}

/** `"art": "name"`, or `{ "id": "name", "variants": [{ "requires": …, "id": "other" }] }`; an empty variant id is no picture. */
function normalizeArt(v: unknown): StoryArt | undefined {
  const name = (x: unknown) => (SAFE_ID.test(str(x)) ? str(x) : "");
  if (!isRecord(v)) return name(v) ? { id: name(v) } : undefined;
  const variants = records(v.variants)
    .map((x) => ({ requires: normalizeCondition(x.requires), id: name(x.id) }))
    // A variant with no condition would always win, and one with a misspelt name would hide the picture it stands beside.
    .filter((x, i) => x.requires && (x.id || records(v.variants)[i].id === ""));
  if (!name(v.id) && !variants.length) return undefined;
  return { id: name(v.id), variants: variants.length ? variants : undefined };
}

/** Whether a choice's or an anytime ending's condition holds now. No condition always holds. (Shared with the browser demo.) */
export function conditionHolds(cond: StoryCondition | undefined, state: Pick<StorySaveState, "flags" | "affection">): boolean {
  return sharedConditionHolds(cond, state);
}

/** The choices of a beat that are open now, in the order the story lists them (the brain's `choice=N` counts these). */
export function openBranches(beat: StoryBeat, state: Pick<StorySaveState, "flags" | "affection">): StoryBranch[] {
  return sharedOpenBranches(beat, state);
}

/** The anytime endings that are open now (never from an ending beat). */
export function openAnytimeEndings(manifest: StoryManifest, beat: StoryBeat, state: Pick<StorySaveState, "flags" | "affection">): StoryAnytimeEnding[] {
  if (beat.ending) return [];
  return manifest.anytimeEndings.filter((e) => e.beat !== beat.id && conditionHolds(e.requires, state));
}

/** What the page shows for a beat's time: its own label, or "Day N". */
export function whenLabel(item: { when?: string; day: number }): string {
  return sharedWhenLabel(item);
}

/**
 * A story.json is written by hand or by an agent, so nothing in it is taken on trust: what is optional gets a default, entries that make no
 * sense are dropped, and a file without a title or a single beat is not a story (null).
 */
export function normalizeStory(raw: unknown, id: string): StoryManifest | null {
  if (!isRecord(raw) || raw.format !== 1 || raw.id !== id || !str(raw.title)) return null;
  const setting = isRecord(raw.setting) ? raw.setting : {};
  const protagonist = isRecord(raw.protagonist) ? raw.protagonist : {};
  const characters: StoryCharacter[] = records(raw.characters)
    .filter((c) => SAFE_ID.test(str(c.id)) && !RESERVED_IDS.has(str(c.id)))
    .map((c) => ({
      id: str(c.id),
      name: str(c.name) || str(c.id),
      pack: str(c.pack),
      role: str(c.role),
      age: num(c.age, 0),
      personality: str(c.personality),
      voice: str(c.voice),
      speechPitch: Math.min(1.5, Math.max(0.5, num(c.speechPitch, 1))),
    }));
  const locations: StoryManifest["locations"] = {};
  for (const [key, value] of Object.entries(isRecord(raw.locations) ? raw.locations : {})) {
    if (!isRecord(value)) continue;
    locations[key] = { name: str(value.name) || key, bg: str(value.bg) || undefined, placeholderGradient: str(value.placeholderGradient) || undefined };
  }
  const beats: StoryBeat[] = records(raw.beats)
    .filter((b) => SAFE_ID.test(str(b.id)))
    .map((b) => ({
      id: str(b.id),
      day: num(b.day, 1),
      when: str(b.when).trim().slice(0, 40) || undefined,
      timeOfDay: str(b.timeOfDay) || "Daytime",
      locationId: str(b.locationId) || "Somewhere",
      cast: records(b.cast)
        .filter((m) => SAFE_ID.test(str(m.id)))
        .map((m) => ({
          id: str(m.id),
          slot: m.slot === "left" || m.slot === "right" ? m.slot : ("center" as StorySlot),
          emotion: VALID_EMOTIONS.has(m.emotion as StoryEmotion) ? (m.emotion as StoryEmotion) : "neutral",
          ...(SAFE_ID.test(str(m.look)) ? { look: str(m.look) } : {}),
        })),
      summary: str(b.summary),
      direction: str(b.direction),
      ending: isRecord(b.ending) && SAFE_ID.test(str(b.ending.id)) ? { id: str(b.ending.id), title: str(b.ending.title) || str(b.ending.id) } : undefined,
      branches: records(b.branches)
        .filter((br) => str(br.intent) && SAFE_ID.test(str(br.nextBeat)))
        .map((br) => ({
          intent: str(br.intent),
          nextBeat: str(br.nextBeat),
          affection: numbers(br.affection, 5),
          setFlags: Array.isArray(br.setFlags) ? flagList(br.setFlags) : undefined,
          requires: normalizeCondition(br.requires),
          label: str(br.label).trim() || undefined,
          reply: str(br.reply).trim() || undefined,
        })),
      script: normalizeScript(b.script),
      art: normalizeArt(b.art),
    }));
  if (!beats.length) return null;
  const endingBeats = new Set(beats.filter((b) => b.ending).map((b) => b.id));
  const anytimeEndings: StoryAnytimeEnding[] = records(raw.anytimeEndings)
    .filter((e) => endingBeats.has(str(e.beat)) && str(e.when).trim())
    .map((e) => ({ beat: str(e.beat), when: str(e.when).trim(), requires: normalizeCondition(e.requires) }));
  const rules = Array.isArray(raw.rules) ? raw.rules.filter((r): r is string => typeof r === "string" && r.trim() !== "").map((r) => r.trim()) : [];
  return {
    format: 1,
    id,
    title: str(raw.title),
    subtitle: str(raw.subtitle) || undefined,
    blurb: str(raw.blurb),
    medium: str(raw.medium).trim() || "interactive Japanese visual novel",
    rules,
    affectionLabel: str(raw.affectionLabel).trim().slice(0, 24) || "Affection",
    workModeHandoff: raw.workModeHandoff !== false,
    setting: {
      town: str(setting.town),
      university: str(setting.university),
      season: str(setting.season),
      genre: str(setting.genre),
      crucible: str(setting.crucible),
    },
    protagonist: {
      defaultName: str(protagonist.defaultName) || "Ren",
      fixedName: protagonist.fixedName === true,
      pack: str(protagonist.pack),
      age: num(protagonist.age, 0),
      bio: str(protagonist.bio),
    },
    characters,
    relationship: str(raw.relationship),
    locations,
    startBeat: str(raw.startBeat) || beats[0].id,
    maxImprovTurns: num(raw.maxImprovTurns, 3),
    divergenceThreshold: num(raw.divergenceThreshold, 3),
    flags: flagList(raw.flags),
    anytimeEndings,
    beats,
    carryOver: carryOverOf({ id, carryOver: raw.carryOver }),
  };
}

export function loadStory(id: string, bundledDir: string, userDir: string): { manifest: StoryManifest; source: "bundled" | "user" } | null {
  if (!isStoryId(id)) return null;
  for (const [dir, source] of [
    [userDir, "user"] as const,
    [bundledDir, "bundled"] as const,
  ]) {
    const file = path.join(dir, id, "story.json");
    if (!fs.existsSync(file)) continue;
    try {
      const manifest = normalizeStory(JSON.parse(fs.readFileSync(file, "utf8")), id);
      if (manifest) return { manifest, source };
    } catch {
      // ignore invalid story file
    }
  }
  return null;
}

export function resolveStoryBgPath(storyId: string, bgId: string, bundledDir: string, userDir: string): string | null {
  if (!isStoryId(storyId) || !isStoryId(bgId)) return null;
  for (const root of [userDir, bundledDir]) {
    const bgDir = path.join(root, storyId, "backgrounds");
    for (const ext of BG_EXTS) {
      const candidate = path.join(bgDir, `${bgId}${ext}`);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }
  return null;
}

/** A sprite picture's name: an emotion, optionally with `-blink` or `-talk1..3`. */
const SPRITE_STEM = /^(neutral|happy|shy|surprised|sad|angry|thinking)(-blink|-talk[1-3])?$/;

/**
 * A character's own picture inside the story's folder (`sprites/<character>/<stem>.webp`). Stories keep their sprites here rather than as
 * picture packs, so a story's characters (children, for one) never show up among the companion's looks.
 */
export function resolveStorySpritePath(storyId: string, charId: string, stem: string, bundledDir: string, userDir: string): string | null {
  if (!isStoryId(storyId) || !SAFE_ID.test(charId) || !SPRITE_STEM.test(stem)) return null;
  for (const root of [userDir, bundledDir]) {
    for (const ext of BG_EXTS) {
      const candidate = path.join(root, storyId, "sprites", charId, `${stem}${ext}`);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
  }
  return null;
}

export function resolveStoryProtagonistPath(storyId: string, bundledDir: string, userDir: string): string | null {
  if (!isStoryId(storyId)) return null;
  for (const root of [userDir, bundledDir]) {
    for (const ext of BG_EXTS) {
      const candidate = path.join(root, storyId, `protagonist${ext}`);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }
  return null;
}

export function resolveStoryEndingPath(storyId: string, endingId: string, bundledDir: string, userDir: string): string | null {
  return resolveStoryPicture("endings", storyId, endingId, bundledDir, userDir);
}

export function resolveStoryScenePath(storyId: string, artId: string, bundledDir: string, userDir: string): string | null {
  return resolveStoryPicture("scenes", storyId, artId, bundledDir, userDir);
}

function resolveStoryPicture(folder: "endings" | "scenes", storyId: string, id: string, bundledDir: string, userDir: string): string | null {
  if (!isStoryId(storyId) || !isStoryId(id)) return null;
  for (const root of [userDir, bundledDir]) {
    const dir = path.join(root, storyId, folder);
    for (const ext of BG_EXTS) {
      const candidate = path.join(dir, `${id}${ext}`);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }
  return null;
}

export function listStories(bundledDir: string, userDir: string, savesDir: string): StoryCatalogItem[] {
  const seen = new Set<string>();
  const items: StoryCatalogItem[] = [];
  for (const [root, source] of [
    [userDir, "user"] as const,
    [bundledDir, "bundled"] as const,
  ]) {
    if (!fs.existsSync(root)) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || !isStoryId(ent.name) || seen.has(ent.name)) continue;
      const loaded = loadStory(ent.name, bundledDir, userDir);
      if (!loaded) continue;
      seen.add(ent.name);
      const { manifest } = loaded;
      const auto = loadSaveFile(savesDir, manifest.id, "auto");
      const slots = listSaveSlots(savesDir, manifest.id);
      const startBeat = manifest.beats.find((b) => b.id === manifest.startBeat) ?? manifest.beats[0];
      const startBg = startBeat ? manifest.locations[startBeat.locationId]?.bg ?? null : null;
      const hasCover = startBg ? resolveStoryBgPath(manifest.id, startBg, bundledDir, userDir) !== null : false;
      items.push({
        id: manifest.id,
        title: manifest.title,
        subtitle: manifest.subtitle,
        blurb: manifest.blurb,
        defaultProtagonistName: manifest.protagonist.defaultName,
        fixedProtagonistName: manifest.protagonist.fixedName,
        protagonistPack: manifest.protagonist.pack,
        characters: manifest.characters.map((c) => ({ id: c.id, name: c.name, pack: c.pack, role: c.role })),
        source,
        hasAutoSave: auto !== null,
        autoSaveSummary: auto ? summarizeSave("auto", "Auto-save", auto) : null,
        slots,
        coverBg: hasCover && startBg ? `/story-bg/${encodeURIComponent(manifest.id)}/${encodeURIComponent(startBg)}` : null,
        ...(manifest.carryOver
          ? {
              carryOver: {
                fromTitle: carryFromTitle(manifest.carryOver, bundledDir, userDir),
                freshLabel: manifest.carryOver.fresh.label,
                freshEnding: manifest.carryOver.fresh.endingTitle || manifest.carryOver.fresh.ending,
                freshAffection: { ...manifest.carryOver.fresh.affection },
                saves: carrySaves(savesDir, manifest.carryOver),
              },
            }
          : {}),
      });
    }
  }
  return items;
}

/** What the earlier story is called: its own title when it is here, else what the continuing story calls it, else its id. */
export function carryFromTitle(carry: StoryCarryOver, bundledDir: string, userDir: string): string {
  return loadStory(carry.from, bundledDir, userDir)?.manifest.title ?? (carry.title || carry.from);
}

/**
 * The saves of the earlier story that a new game may start from, newest first: the auto-save, the slots and the copy kept of each ending
 * reached (`finished-<ending>`), one of each, and only those at an ending the story takes.
 */
export function carrySaves(savesDir: string, carry: StoryCarryOver): StoryCarrySave[] {
  const dir = path.join(savesDir, carry.from);
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: StoryCarrySave[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const key = file.slice(0, -5);
    const data = loadSaveFile(savesDir, carry.from, key);
    if (!data || !canCarry(carry, data) || !data.ending) continue;
    const same = `${data.ending.id}:${data.updatedAt}`;
    if (seen.has(same)) continue;
    seen.add(same);
    out.push({ key, protagonistName: data.protagonistName, ending: data.ending, affection: carriedValues(carry, data.affection), updatedAt: data.updatedAt });
  }
  // The kept copy of an ending wins over a slot with the same game in it, so the list names the ending's own file.
  out.sort((a, b) => b.updatedAt - a.updatedAt || Number(b.key.startsWith("finished-")) - Number(a.key.startsWith("finished-")));
  return out;
}

/**
 * A new game of a story that continues another: fresh (`from` "fresh" or nothing), or from the earlier story's save `from`. Null when that
 * save is not one it can start from.
 */
export function createCarriedStoryState(
  manifest: StoryManifest,
  savesDir: string,
  fromTitle: string,
  from: string | undefined,
  protagonistName?: string,
): StorySaveState | null {
  const state = createInitialStoryState(manifest, protagonistName);
  const carry = manifest.carryOver;
  if (!carry) return state;
  let saved: StorySaveState | null = null;
  if (from && from !== "fresh") {
    saved = loadSaveFile(savesDir, carry.from, from);
    if (!saved || !canCarry(carry, saved)) return null;
  }
  const start = carriedStart(carry, manifest.characters.map((c) => c.id), saved, fromTitle);
  return { ...state, flags: start.flags, affection: start.affection, carried: start.carried };
}

export function createInitialStoryState(manifest: StoryManifest, protagonistName?: string): StorySaveState {
  const beat = manifest.beats.find((b) => b.id === manifest.startBeat) ?? manifest.beats[0];
  const loc = manifest.locations[beat.locationId] ?? { name: beat.locationId, bg: undefined };
  const firstSpeaker = beat.cast[0]?.id ?? "narrator";
  const char = manifest.characters.find((c) => c.id === firstSpeaker);
  const affection: Record<string, number> = {};
  for (const c of manifest.characters) affection[c.id] = 0;
  return {
    storyId: manifest.id,
    protagonistName: manifest.protagonist.fixedName
      ? cleanProtagonistName(manifest.protagonist.defaultName)
      : cleanProtagonistName(protagonistName, manifest.protagonist.defaultName),
    beatId: beat.id,
    day: beat.day,
    when: whenLabel(beat),
    timeOfDay: beat.timeOfDay,
    locationId: beat.locationId,
    locationName: loc.name,
    bg: loc.bg ?? null,
    cast: beat.cast.map((m) => ({ ...m })),
    speaker: firstSpeaker,
    speakerName: char ? char.name : firstSpeaker === "narrator" ? "Narrator" : firstSpeaker,
    emotion: beat.cast[0]?.emotion ?? "neutral",
    affection,
    flags: [],
    improvTurns: 0,
    divergenceScore: 0,
    suggestWorkMode: false,
    ending: beat.ending ?? null,
    turns: [],
    updatedAt: Date.now(),
  };
}

/** Strips `[story ...]` tags (and any trailing incomplete one, down to its `[`, while streaming) and extracts the last tag update. */
/** The line the brain puts where a new scene starts, and the heading the story keeps in its place. */
const SCENE_LINE = /^[ \t]*\[scene\b[^\]\n]*\][ \t]*$/i;

export function parseStoryOutput(raw: string): { text: string; update: StoryTagUpdate; sceneAt?: number } {
  const update: StoryTagUpdate = { affection: {}, flags: [], improv: false, diverge: false };
  const stripped = raw
    .replace(/\[story\s+([^\]]+)\]/gi, (_full, body: string) => {
      const pairs = body.match(/[a-z0-9_-]+=(?:"[^"]*"|'[^']*'|[^\s\]]+)/gi) ?? [];
      for (const pair of pairs) {
        const eq = pair.indexOf("=");
        if (eq <= 0) continue;
        const key = pair.slice(0, eq).toLowerCase();
        const val = pair
          .slice(eq + 1)
          .replace(/^["']|["']$/g, "")
          .trim();
        if (!val) continue;
        if (key === "beat" && SAFE_ID.test(val)) {
          update.beat = val;
        } else if (key === "choice" && /^\d{1,2}$/.test(val)) {
          update.choice = Number.parseInt(val, 10);
        } else if (key === "speaker" && SAFE_ID.test(val.toLowerCase())) {
          update.speaker = val.toLowerCase();
        } else if (key === "emotion" && VALID_EMOTIONS.has(val.toLowerCase() as StoryEmotion)) {
          update.emotion = val.toLowerCase() as StoryEmotion;
        } else if (key === "bg") {
          update.bg = val.toLowerCase() === "none" ? null : SAFE_ID.test(val.toLowerCase()) ? val.toLowerCase() : undefined;
        } else if (key === "improv") {
          update.improv = val.toLowerCase() === "true" || val === "1";
        } else if (key === "diverge") {
          update.diverge = val.toLowerCase() === "true" || val === "1";
        } else if (key === "ending" && SAFE_ID.test(val.toLowerCase())) {
          update.ending = val.toLowerCase();
        } else if (key === "flag" || key === "flags") {
          for (const f of val.split(",")) {
            const clean = f.trim().toLowerCase();
            if (SAFE_ID.test(clean) && !update.flags.includes(clean)) update.flags.push(clean);
          }
        } else if (/^[+-]?\d+$/.test(val) && SAFE_ID.test(key)) {
          const delta = Math.max(-2, Math.min(2, Number.parseInt(val, 10)));
          if (delta !== 0) update.affection[key] = (update.affection[key] ?? 0) + delta;
        }
      }
      return "";
    })
    .replace(/\[(?:s(?:t(?:o(?:r(?:y(?:\s[^\]]*)?)?)?)?)?)?$/i, "")
    .replace(/\[sc(?:e(?:n(?:e[^\]\n]*)?)?)?$/i, "");

  // Where the new scene starts, counted in paragraphs (lines with something on them) as the page counts them.
  let sceneAt: number | undefined;
  let count = 0;
  const lines: string[] = [];
  for (const line of stripped.split("\n")) {
    if (SCENE_LINE.test(line)) {
      sceneAt ??= count;
      continue;
    }
    if (line.trim()) count++;
    lines.push(line);
  }
  const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  return { text, update, ...(sceneAt === undefined ? {} : { sceneAt }) };
}

/**
 * Puts the new scene's heading into a reply that moves on, where the brain marked it. With no mark it goes before the last
 * paragraph: late is better than a picture of a place the text has not reached.
 */
export function splitScene(text: string, sceneAt: number | undefined, heading: string): { text: string; at: number } {
  const parts = text.split("\n").filter((line) => line.trim());
  const at = Math.max(0, Math.min(sceneAt ?? parts.length - 1, parts.length - 1));
  parts.splice(at, 0, `[scene ${heading.replace(/[\[\]\n]/g, " ")}]`);
  return { text: parts.join("\n\n"), at };
}

export function applyStoryUpdate(manifest: StoryManifest, prev: StorySaveState, update: StoryTagUpdate): StorySaveState {
  const next: StorySaveState = {
    ...prev,
    cast: prev.cast.map((m) => ({ ...m })),
    affection: { ...prev.affection },
    flags: [...prev.flags],
    turns: [...prev.turns],
    updatedAt: Date.now(),
  };

  // Where the brain may go from here: an open choice of the current beat, or an open anytime ending. Anything else is not a move:
  // a beat whose condition does not hold (or that is not a choice of this beat at all) stays closed whatever the brain writes.
  const current = manifest.beats.find((b) => b.id === prev.beatId);
  const choices = current ? openBranches(current, prev) : [];
  const anytime = current ? openAnytimeEndings(manifest, current, prev) : [];
  let branch: StoryBranch | undefined;
  let target: string | undefined;
  const picked = update.choice ? choices[update.choice - 1] : undefined;
  if (picked && (!update.beat || update.beat === picked.nextBeat)) {
    branch = picked;
    target = picked.nextBeat;
  } else if (update.beat && update.beat !== prev.beatId) {
    const matches = choices.filter((br) => br.nextBeat === update.beat);
    if (matches.length) {
      target = update.beat;
      // Two choices can lead to the same beat with different effects; without a choice number neither is assumed.
      if (matches.length === 1) branch = matches[0];
    } else if (anytime.some((e) => e.beat === update.beat)) {
      target = update.beat;
    }
  }
  if (!target && update.ending) {
    const end = anytime.find((e) => manifest.beats.find((b) => b.id === e.beat)?.ending?.id === update.ending);
    if (end) target = end.beat;
  }

  // Affection: the brain's own judgement of this turn (only for known cast members, clamped -2..+2), except where the choice taken says
  // what it is worth; the story file's numbers win over the brain's for those characters.
  const charIds = new Set(manifest.characters.map((c) => c.id));
  const deltas: Record<string, number> = {};
  for (const [id, delta] of Object.entries(update.affection)) {
    if (charIds.has(id)) deltas[id] = Math.max(-2, Math.min(2, delta));
  }
  for (const [id, delta] of Object.entries(branch?.affection ?? {})) {
    if (charIds.has(id)) deltas[id] = delta;
  }
  for (const [id, delta] of Object.entries(deltas)) next.affection[id] = (next.affection[id] ?? 0) + delta;

  // Flags: the choice's own, and what the brain notes. A flag a condition tests comes only from a choice (or the story's `flags` list), or a
  // brain could open a condition by naming it.
  const guarded = conditionFlags(manifest);
  const fromBrain = update.flags.filter((f) => !guarded.has(f) || manifest.flags.includes(f));
  for (const flag of [...(branch?.setFlags ?? []), ...fromBrain]) {
    if (!next.flags.includes(flag)) next.flags.push(flag);
  }

  const beat = target ? manifest.beats.find((b) => b.id === target) : undefined;
  if (beat) {
    next.beatId = beat.id;
    next.day = beat.day;
    next.when = whenLabel(beat);
    next.timeOfDay = beat.timeOfDay;
    next.locationId = beat.locationId;
    const loc = manifest.locations[beat.locationId];
    next.locationName = loc ? loc.name : beat.locationId;
    next.bg = loc?.bg ?? null;
    next.cast = beat.cast.map((m) => ({ ...m }));
    next.improvTurns = 0;
    if (beat.ending) next.ending = { ...beat.ending };
  } else if (update.improv) {
    next.improvTurns = prev.improvTurns + 1;
    next.divergenceScore = prev.divergenceScore + 1;
  }

  // Optional bg override (e.g. bg=none during an improvised detour)
  if (update.bg !== undefined) {
    next.bg = update.bg;
  }

  // Speaker & emotion
  const speakerId = update.speaker ?? prev.speaker;
  next.speaker = speakerId;
  const char = manifest.characters.find((c) => c.id === speakerId);
  if (char) {
    next.speakerName = char.name;
  } else if (speakerId === "protagonist") {
    next.speakerName = next.protagonistName;
  } else {
    next.speakerName = "Narrator";
  }
  const emotion = update.emotion ?? prev.emotion;
  next.emotion = emotion;
  if (char) {
    const existing = next.cast.find((m) => m.id === char.id);
    if (existing) {
      existing.emotion = emotion;
    } else if (next.cast.length < 2) {
      const usedSlots = new Set(next.cast.map((m) => m.slot));
      const slot: StorySlot = !usedSlots.has("center") && next.cast.length === 0 ? "center" : !usedSlots.has("left") ? "left" : "right";
      next.cast.push({ id: char.id, slot, emotion });
    }
  }

  // An ending comes only with its beat (entered above); `ending=<id>` alone cannot end the story somewhere else.

  // Far-divergence suggestion to design a custom scenario in Work mode
  if (manifest.workModeHandoff && (update.diverge || next.divergenceScore >= manifest.divergenceThreshold)) {
    next.suggestWorkMode = true;
  }

  return next;
}

/** Every flag a condition of the story tests. */
export function conditionFlags(manifest: StoryManifest): Set<string> {
  const out = new Set<string>();
  const addCond = (c?: StoryCondition) => {
    for (const f of [...(c?.flags ?? []), ...(c?.notFlags ?? []), ...(c?.anyFlags ?? [])]) out.add(f);
  };
  for (const b of manifest.beats) for (const br of b.branches) addCond(br.requires);
  for (const e of manifest.anytimeEndings) addCond(e.requires);
  return out;
}

export function buildStorySystemPrompt(manifest: StoryManifest, state: StorySaveState): string {
  const place = [manifest.setting.town, manifest.setting.university].filter(Boolean).join(" & ");
  const settingLine = [place, manifest.setting.season, manifest.setting.genre && `Genre: ${manifest.setting.genre}`].filter(Boolean).join(". ");
  const speakers = [...manifest.characters.map((c) => c.id), "narrator"].join("|");
  const affectionKeys = manifest.characters.map((c) => `${c.id}=<+0|+1|+2|-1> `).join("");
  const example = manifest.characters[0];
  const exampleTag = `[story choice=1 beat=${(manifest.beats[1] ?? manifest.beats[0]).id} speaker=${example?.id ?? "narrator"} emotion=happy${example ? ` ${example.id}=+1` : ""}]`;

  const castLines = manifest.characters
    .map(
      (c) =>
        `- **${c.name}** (id: \`${c.id}\`${c.age > 0 ? `, age ${c.age}` : ""}, ${c.role}): ${c.personality} Voice: ${c.voice}`,
    )
    .join("\n");

  const beatList = manifest.beats
    .map((b) => `  - \`${b.id}\` (${whenLabel(b)} · ${b.timeOfDay} · ${manifest.locations[b.locationId]?.name ?? b.locationId}): ${b.summary}`)
    .join("\n");
  const rules = manifest.rules.length ? [``, `## Rules of this story`, ...manifest.rules.map((r) => `- ${r}`)] : [];
  const carried = state.carried;
  const before = carried
    ? [
        ``,
        `## Before this story`,
        `This story continues "${carried.fromTitle}". ${
          carried.fresh
            ? `The player started fresh${carried.ending ? `: take it that it ended as "${carried.ending.title}"` : ""}.`
            : `The player's own game of it ended as "${carried.ending?.title ?? "finished"}"; its ${manifest.affectionLabel.toLowerCase()} and flags carry over (the turn context shows them).`
        }`,
        ...carried.recap.map((r) => `- ${r}`),
      ]
    : [];
  const medium = manifest.medium.replace(/^(an?|the)\s+/i, "");

  return [
    `You are the narrator and character director for ${/^[aeiou]/i.test(medium) ? "an" : "a"} ${medium} titled "${manifest.title}".`,
    settingLine && `Setting: ${settingLine}.`,
    manifest.setting.crucible && `Central crucible: ${manifest.setting.crucible}`,
    ``,
    `Protagonist: ${state.protagonistName}${manifest.protagonist.age > 0 ? ` (age ${manifest.protagonist.age})` : ""}. ${manifest.protagonist.bio}`,
    ``,
    `Cast:`,
    castLines,
    `Relationship between cast: ${manifest.relationship}`,
    ``,
    `Scenario beats (valid beat IDs; a beat is only reached through a choice the turn context lists as open):`,
    beatList,
    ...rules,
    ...before,
    ``,
    `## Writing Craft & Anti-AI-Tells Rules`,
    `- Keep each reply crisp and screen-friendly like a real visual novel: 1–2 short sensory narration lines (wrapped in *asterisks*) and 1–3 spoken lines with clear speaker attribution when two characters share the scene.`,
    `- Never present a list of choices or ask "What do you choose: A, B, or C?" End naturally in-scene so the player can type anything they want.`,
    `- Keep every character's voice distinct, as the cast list describes it.`,
    `- Avoid AI writing tells: no negative parallelism ("not X, but Y", "it wasn't X, it was Y"), no participle significance-closers ("...underscoring how far they'd come"), no vague clichés ("something shifted", "everything changed"), no overuse of em dashes, and avoid filler words like delve, tapestry, palpable, poignant, bittersweet, pivotal.`,
    `- Show emotion through small concrete actions and pauses rather than naming the feeling.`,
    ``,
    `## Hidden State Tag Protocol (REQUIRED as the first line of every reply)`,
    `Begin every single reply with ONE hidden tag on its own first line, before any prose (never mention the tag in prose). Decide what the player's action does, write that in the tag, then write the scene that follows from it:`,
    `[story choice=<n> beat=<beatId> speaker=<${speakers}> emotion=<neutral|happy|shy|surprised|sad|angry|thinking> ${affectionKeys}flag=<optional_flag> improv=<true|false>${manifest.workModeHandoff ? " diverge=<true|false>" : ""}]`,
    `- Only include keys that apply (e.g. \`${exampleTag}\`).`,
    `- Move on only when what the player says or does carries out an open choice, all of what it describes. A question, a remark or small talk belongs to the scene you are in: answer it there and stop, with no \`choice\` and no new \`beat\`, even when it touches what a choice is about. When in doubt, stay: the player can always say more.`,
    `- When it does carry one out, write its number as \`choice=<n>\` and its \`beat=<nextBeat>\`; the story applies that choice's ${manifest.affectionLabel.toLowerCase()} and flags itself. A beat that is not an open choice is not reached, whatever the tag says. When advancing to a new beat, first answer what the player did in the scene as it is, then put \`[scene]\` on a line of its own, then in the same reply write the new scene from its direction (the turn context gives it) as far as that direction says to go. The picture on screen changes at that line.`,
    `- If the player goes off-script, improvise in character for up to ${manifest.maxImprovTurns} turns with \`improv=true\` (keeping the current beat ID, or setting \`bg=none\` if they go somewhere unmapped), then steer naturally back to the next time-of-day anchor.`,
    manifest.workModeHandoff
      ? `- If the player persistently rejects the main scenario or pushes far off-rail, set \`diverge=true\` and gently mention in a brief out-of-character closing note that they can switch to **Work mode** to design their own custom scenario in \`data/stories/\`.`
      : `- If the player persistently rejects the main scenario, keep steering back to it in character; this story has no other place to go.`,
    `- When an ending beat concludes, include \`ending=<endingId>\` in the tag.`,
  ].join("\n");
}

export function buildStoryTurnContext(manifest: StoryManifest, state: StorySaveState, isOpening: boolean, cutIn = false): string {
  const beat = manifest.beats.find((b) => b.id === state.beatId) ?? manifest.beats[0];
  const open = openBranches(beat, state);
  const branches = beat.ending
    ? `  (Ending beat — bring the scene to a close that fits it and include ending=${beat.ending.id})`
    : open.length
      ? open.map((br, i) => `  - choice=${i + 1}: only if the player does this: "${br.intent}" -> beat=${br.nextBeat}`).join("\n")
      : "  (No choice is open: improvise in this beat.)";
  const anytime = openAnytimeEndings(manifest, beat, state);
  const anytimeLines = anytime.length
    ? [`Endings open at any time (only when the player really does this):`, ...anytime.map((e) => `  - ${e.when} -> beat=${e.beat}`)]
    : [];

  // A move is narrated in the reply that makes it, so the brain needs the next scene's direction now: by the following turn it is written.
  const reachable = new Set([...(beat.ending ? [] : open.map((br) => br.nextBeat)), ...anytime.map((e) => e.beat)]);
  reachable.delete(beat.id);
  const nextScenes = isOpening
    ? []
    : manifest.beats
        .filter((b) => reachable.has(b.id) && b.direction)
        .map((b) => `  - beat=${b.id} (${whenLabel(b)} · ${b.timeOfDay} · ${manifest.locations[b.locationId]?.name ?? b.locationId}): ${b.direction}`);
  const nextLines = nextScenes.length
    ? [`Directions of the scenes you may move to (use only the one the player's action leads to; say nothing from the others):`, ...nextScenes]
    : [];

  const affLine = Object.entries(state.affection)
    .map(([k, v]) => `${k}:${v}`)
    .join(", ");
  const flagsLine = state.flags.length ? state.flags.join(", ") : "none";

  const recent =
    !isOpening && state.turns.length > 0
      ? "\nRecent transcript (for continuity):\n" +
        state.turns
          .slice(-6)
          .map((t) => `${t.role === "player" ? state.protagonistName : t.speakerName}: ${t.text}`)
          .join("\n")
      : "";

  return [
    `[Story Director Context — do not repeat verbatim]`,
    `Current Beat: ${beat.id} (${whenLabel(beat)} · ${beat.timeOfDay} · ${state.locationName})`,
    isOpening ? `Scene Direction: ${beat.direction}` : `Direction of this scene (it is already on screen; do not write it again): ${beat.direction}`,
    `${manifest.affectionLabel}: ${affLine} | Flags: ${flagsLine} | Improv turns on this beat: ${state.improvTurns}/${manifest.maxImprovTurns}${manifest.workModeHandoff ? ` | Divergence: ${state.divergenceScore}/${manifest.divergenceThreshold}` : ""}`,
    // A line typed before the scene had finished: it is answered, and the story stays where it is.
    ...(cutIn
      ? [
          `${state.protagonistName} cut in before this scene had finished. React to what they just said or did, improvising in this scene, then steer back to the moment it was leading to and stop there. No choice is open in this reply: no choice=, no beat=, no [scene].`,
        ]
      : [`Open choices from this beat:`, branches, ...anytimeLines, ...nextLines]),
    isOpening ? `Begin the story now at "${beat.id}" with a vivid, grounded opening scene and wait for ${state.protagonistName}'s response.` : "",
    recent,
    // Last, because it is the line a small model still has in mind when it starts writing.
    "Begin your reply with the [story ...] tag on its own line, then the scene.",
  ]
    .filter(Boolean)
    .join("\n");
}

// --- Save / Load persistence (data/story-saves/<storyId>/<slot>.json) ---

function saveFilePath(savesDir: string, storyId: string, slot: string): string {
  return path.join(savesDir, storyId, `${slot}.json`);
}

function summarizeSave(slot: string, label: string, data: StorySaveState): StorySaveSlotSummary {
  return {
    slot,
    label,
    protagonistName: data.protagonistName,
    day: data.day,
    when: whenLabel(data),
    timeOfDay: data.timeOfDay,
    locationName: data.locationName,
    beatId: data.beatId,
    ending: data.ending,
    updatedAt: data.updatedAt,
  };
}

export function writeSaveFile(savesDir: string, storyId: string, slot: string, state: StorySaveState): void {
  if (!isStoryId(storyId) || !isStoryId(slot)) throw new Error("Invalid story or slot id");
  const file = saveFilePath(savesDir, storyId, slot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state, null, 2), "utf8");
}

export function loadSaveFile(savesDir: string, storyId: string, slot: string): StorySaveState | null {
  if (!isStoryId(storyId) || !isStoryId(slot)) return null;
  const file = saveFilePath(savesDir, storyId, slot);
  if (!fs.existsSync(file)) return null;
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    const whole =
      isRecord(data) && typeof data.beatId === "string" && isRecord(data.affection) && Array.isArray(data.cast) && Array.isArray(data.flags) && Array.isArray(data.turns);
    return whole ? (data as unknown as StorySaveState) : null;
  } catch {
    return null;
  }
}

export function deleteSaveFile(savesDir: string, storyId: string, slot: string): boolean {
  if (!isStoryId(storyId) || !isStoryId(slot)) return false;
  const file = saveFilePath(savesDir, storyId, slot);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}

export function listSaveSlots(savesDir: string, storyId: string): StorySaveSlotSummary[] {
  if (!isStoryId(storyId)) return [];
  const dir = path.join(savesDir, storyId);
  if (!fs.existsSync(dir)) return [];
  const out: StorySaveSlotSummary[] = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".json")) continue;
    const slot = file.slice(0, -5);
    // The copy kept of each ending reached is for a story that continues this one, not a slot.
    if (slot === "auto" || slot.startsWith("finished-") || !isStoryId(slot)) continue;
    const data = loadSaveFile(savesDir, storyId, slot);
    if (!data) continue;
    out.push(summarizeSave(slot, slot.replace(/^slot-/, "Slot "), data));
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}
