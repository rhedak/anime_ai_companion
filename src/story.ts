import fs from "node:fs";
import path from "node:path";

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
}

export interface StoryCastMember {
  id: string;
  slot: StorySlot;
  emotion: StoryEmotion;
}

export interface StoryBranch {
  intent: string;
  nextBeat: string;
  affection?: Record<string, number>;
  setFlags?: string[];
}

export interface StoryBeat {
  id: string;
  day: number;
  timeOfDay: string;
  locationId: string;
  cast: StoryCastMember[];
  summary: string;
  direction: string;
  ending?: { id: string; title: string };
  branches: StoryBranch[];
}

export interface StoryManifest {
  format: 1;
  id: string;
  title: string;
  subtitle?: string;
  blurb: string;
  setting: {
    town: string;
    university: string;
    season: string;
    genre: string;
    crucible: string;
  };
  protagonist: {
    defaultName: string;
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
  beats: StoryBeat[];
}

export interface StoryTurnEntry {
  role: "player" | "story";
  speaker: string;
  speakerName: string;
  emotion: StoryEmotion;
  text: string;
  beatId: string;
  day: number;
  timeOfDay: string;
  locationName: string;
  timestamp: number;
}

export interface StorySaveState {
  storyId: string;
  protagonistName: string;
  beatId: string;
  day: number;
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
  turns: StoryTurnEntry[];
  updatedAt: number;
}

export interface StorySaveSlotSummary {
  slot: string;
  label: string;
  protagonistName: string;
  day: number;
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
  protagonistPack: string;
  characters: Array<{ id: string; name: string; pack: string; role: string }>;
  source: "bundled" | "user";
  hasAutoSave: boolean;
  autoSaveSummary: StorySaveSlotSummary | null;
  slots: StorySaveSlotSummary[];
  coverBg: string | null;
}

export interface StoryTagUpdate {
  beat?: string;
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
const RESERVED_IDS = new Set(["beat", "speaker", "emotion", "bg", "improv", "diverge", "ending", "flag", "flags", "narrator", "protagonist"]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const num = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const records = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : []);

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
      timeOfDay: str(b.timeOfDay) || "Daytime",
      locationId: str(b.locationId) || "Somewhere",
      cast: records(b.cast)
        .filter((m) => SAFE_ID.test(str(m.id)))
        .map((m) => ({
          id: str(m.id),
          slot: m.slot === "left" || m.slot === "right" ? m.slot : ("center" as StorySlot),
          emotion: VALID_EMOTIONS.has(m.emotion as StoryEmotion) ? (m.emotion as StoryEmotion) : "neutral",
        })),
      summary: str(b.summary),
      direction: str(b.direction),
      ending: isRecord(b.ending) && SAFE_ID.test(str(b.ending.id)) ? { id: str(b.ending.id), title: str(b.ending.title) || str(b.ending.id) } : undefined,
      branches: records(b.branches)
        .filter((br) => str(br.intent) && SAFE_ID.test(str(br.nextBeat)))
        .map((br) => ({
          intent: str(br.intent),
          nextBeat: str(br.nextBeat),
          affection: isRecord(br.affection)
            ? Object.fromEntries(Object.entries(br.affection).filter((e): e is [string, number] => typeof e[1] === "number"))
            : undefined,
          setFlags: Array.isArray(br.setFlags) ? br.setFlags.filter((f): f is string => typeof f === "string") : undefined,
        })),
    }));
  if (!beats.length) return null;
  return {
    format: 1,
    id,
    title: str(raw.title),
    subtitle: str(raw.subtitle) || undefined,
    blurb: str(raw.blurb),
    setting: {
      town: str(setting.town),
      university: str(setting.university),
      season: str(setting.season),
      genre: str(setting.genre),
      crucible: str(setting.crucible),
    },
    protagonist: {
      defaultName: str(protagonist.defaultName) || "Ren",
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
    beats,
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
  if (!isStoryId(storyId) || !isStoryId(endingId)) return null;
  for (const root of [userDir, bundledDir]) {
    const endDir = path.join(root, storyId, "endings");
    for (const ext of BG_EXTS) {
      const candidate = path.join(endDir, `${endingId}${ext}`);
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
        protagonistPack: manifest.protagonist.pack,
        characters: manifest.characters.map((c) => ({ id: c.id, name: c.name, pack: c.pack, role: c.role })),
        source,
        hasAutoSave: auto !== null,
        autoSaveSummary: auto ? summarizeSave("auto", "Auto-save", auto) : null,
        slots,
        coverBg: hasCover && startBg ? `/story-bg/${encodeURIComponent(manifest.id)}/${encodeURIComponent(startBg)}` : null,
      });
    }
  }
  return items;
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
    protagonistName: cleanProtagonistName(protagonistName, manifest.protagonist.defaultName),
    beatId: beat.id,
    day: beat.day,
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

/** Strips `[story ...]` tags (and any trailing incomplete `[story ...` while streaming) and extracts the last tag update. */
export function parseStoryOutput(raw: string): { text: string; update: StoryTagUpdate } {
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
    .replace(/\[story(?:\s[^\]]*)?$/i, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { text: stripped, update };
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

  // Apply affection deltas (only for known cast members, clamped -2..+2)
  const charIds = new Set(manifest.characters.map((c) => c.id));
  for (const [id, delta] of Object.entries(update.affection)) {
    if (!charIds.has(id)) continue;
    const clamped = Math.max(-2, Math.min(2, delta));
    next.affection[id] = (next.affection[id] ?? 0) + clamped;
  }

  // Merge flags
  for (const flag of update.flags) {
    if (!next.flags.includes(flag)) next.flags.push(flag);
  }

  // Advance beat if valid and different
  if (update.beat && update.beat !== prev.beatId) {
    const beat = manifest.beats.find((b) => b.id === update.beat);
    if (beat) {
      next.beatId = beat.id;
      next.day = beat.day;
      next.timeOfDay = beat.timeOfDay;
      next.locationId = beat.locationId;
      const loc = manifest.locations[beat.locationId];
      next.locationName = loc ? loc.name : beat.locationId;
      next.bg = loc?.bg ?? null;
      next.cast = beat.cast.map((m) => ({ ...m }));
      next.improvTurns = 0;
      if (beat.ending) next.ending = { ...beat.ending };
    }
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

  // Ending check
  if (update.ending) {
    const endingBeat = manifest.beats.find((b) => b.ending?.id === update.ending);
    if (endingBeat?.ending) {
      next.ending = { ...endingBeat.ending };
    }
  }

  // Far-divergence suggestion to design a custom scenario in Work mode
  if (update.diverge || next.divergenceScore >= manifest.divergenceThreshold) {
    next.suggestWorkMode = true;
  }

  return next;
}

export function buildStorySystemPrompt(manifest: StoryManifest, state: StorySaveState): string {
  const place = [manifest.setting.town, manifest.setting.university].filter(Boolean).join(" & ");
  const settingLine = [place, manifest.setting.season, manifest.setting.genre && `Genre: ${manifest.setting.genre}`].filter(Boolean).join(". ");
  const speakers = [...manifest.characters.map((c) => c.id), "narrator"].join("|");
  const affectionKeys = manifest.characters.map((c) => `${c.id}=<+0|+1|+2|-1> `).join("");
  const example = manifest.characters[0];
  const exampleTag = `[story beat=${(manifest.beats[1] ?? manifest.beats[0]).id} speaker=${example?.id ?? "narrator"} emotion=happy${example ? ` ${example.id}=+1` : ""}]`;

  const castLines = manifest.characters
    .map(
      (c) =>
        `- **${c.name}** (id: \`${c.id}\`, age ${c.age}, ${c.role}): ${c.personality} Voice: ${c.voice}`,
    )
    .join("\n");

  const beatList = manifest.beats
    .map((b) => `  - \`${b.id}\` (Day ${b.day} · ${b.timeOfDay} · ${manifest.locations[b.locationId]?.name ?? b.locationId}): ${b.summary}`)
    .join("\n");

  return [
    `You are the narrator and character director for an interactive Japanese visual novel titled "${manifest.title}".`,
    settingLine && `Setting: ${settingLine}.`,
    manifest.setting.crucible && `Central crucible: ${manifest.setting.crucible}`,
    ``,
    `Protagonist: ${state.protagonistName} (age ${manifest.protagonist.age}). ${manifest.protagonist.bio}`,
    ``,
    `Cast:`,
    castLines,
    `Relationship between cast: ${manifest.relationship}`,
    ``,
    `Scenario beats (valid beat IDs):`,
    beatList,
    ``,
    `## Writing Craft & Anti-AI-Tells Rules`,
    `- Keep each reply crisp and screen-friendly like a real visual novel: 1–2 short sensory narration lines (wrapped in *asterisks*) and 1–3 spoken lines with clear speaker attribution when two characters share the scene.`,
    `- Never present a list of choices or ask "What do you choose: A, B, or C?" End naturally in-scene so the player can type anything they want.`,
    `- Keep every character's voice distinct, as the cast list describes it.`,
    `- Avoid AI writing tells: no negative parallelism ("not X, but Y", "it wasn't X, it was Y"), no participle significance-closers ("...underscoring how far they'd come"), no vague clichés ("something shifted", "everything changed"), no overuse of em dashes, and avoid filler words like delve, tapestry, palpable, poignant, bittersweet, pivotal.`,
    `- Show emotion through small concrete actions and pauses rather than naming the feeling.`,
    ``,
    `## Hidden State Tag Protocol (REQUIRED at the very end of every reply)`,
    `End every single reply with ONE hidden tag on its own final line (never mention the tag in prose):`,
    `[story beat=<beatId> speaker=<${speakers}> emotion=<neutral|happy|shy|surprised|sad|angry|thinking> ${affectionKeys}flag=<optional_flag> improv=<true|false> diverge=<true|false>]`,
    `- Only include keys that apply (e.g. \`${exampleTag}\`).`,
    `- If the player's free-text input maps to one of the current beat's planned branches, advance \`beat=<nextBeat>\` and apply its affection/flags. When advancing to a new beat, narrate the arrival into that new location/scene in the same reply so the stage sprites and location header match the text on screen.`,
    `- If the player goes off-script, improvise warmly in character for up to ${manifest.maxImprovTurns} turns with \`improv=true\` (keeping the current beat ID, or setting \`bg=none\` if they go somewhere unmapped), then steer naturally back to the next time-of-day anchor.`,
    `- If the player persistently rejects the main scenario or pushes far off-rail, set \`diverge=true\` and gently mention in a brief out-of-character closing note that they can switch to **Work mode** to design their own custom scenario in \`data/stories/\`.`,
    `- When an ending beat concludes, include \`ending=<endingId>\` in the tag.`,
  ].join("\n");
}

export function buildStoryTurnContext(manifest: StoryManifest, state: StorySaveState, isOpening: boolean): string {
  const beat = manifest.beats.find((b) => b.id === state.beatId) ?? manifest.beats[0];
  const branches = beat.branches.length
    ? beat.branches
        .map((br) => {
          const aff = br.affection
            ? " " +
              Object.entries(br.affection)
                .map(([k, v]) => `${k}=${v >= 0 ? `+${v}` : v}`)
                .join(" ")
            : "";
          const fl = br.setFlags?.length ? ` flag=${br.setFlags.join(",")}` : "";
          return `  - If player's action matches "${br.intent}" -> beat=${br.nextBeat}${aff}${fl}`;
        })
        .join("\n")
    : "  (Ending beat — bring the scene to a heartfelt close and include ending=" + (beat.ending?.id ?? "done") + ")";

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
    `Current Beat: ${beat.id} (Day ${beat.day} · ${beat.timeOfDay} · ${state.locationName})`,
    `Scene Direction: ${beat.direction}`,
    `Affection: ${affLine} | Flags: ${flagsLine} | Improv turns on this beat: ${state.improvTurns}/${manifest.maxImprovTurns} | Divergence: ${state.divergenceScore}/${manifest.divergenceThreshold}`,
    `Planned branches from this beat:`,
    branches,
    isOpening ? `Begin the story now at "${beat.id}" with a vivid, grounded opening scene and wait for ${state.protagonistName}'s response.` : "",
    recent,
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
    if (slot === "auto" || !isStoryId(slot)) continue;
    const data = loadSaveFile(savesDir, storyId, slot);
    if (!data) continue;
    out.push(summarizeSave(slot, slot.replace(/^slot-/, "Slot "), data));
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}
