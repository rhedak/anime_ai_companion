import fs from "node:fs";
import path from "node:path";
import type { Provider, ProviderEvent, SessionConfig } from "./providers/types.ts";
import {
  applyStoryUpdate,
  buildStorySystemPrompt,
  buildStoryTurnContext,
  carryFromTitle,
  createCarriedStoryState,
  deleteSaveFile,
  isStoryId,
  listSaveSlots,
  listStories,
  loadSaveFile,
  loadStory,
  parseStoryOutput,
  splitScene,
  resolveStoryBgPath,
  resolveStoryEndingPath,
  resolveStoryScenePath,
  resolveStoryProtagonistPath,
  resolveStorySpritePath,
  whenLabel,
  writeSaveFile,
  type StoryCatalogItem,
  type StoryEmotion,
  type StoryManifest,
  type StorySaveState,
} from "./story.ts";
import { beatArt, justArrived } from "../public/story-rules.js";

export interface StoryServiceDeps {
  bundledStoriesDir: string;
  userStoriesDir: string;
  savesDir: string;
  bundledPacksDir: string;
  userPacksDir: string;
  /** Creates a fresh, isolated brain provider in chat mode (no tools, no Chat/Work transcript). */
  createProvider: (persona: (config: SessionConfig) => string) => Provider;
  /** Broadcasts a JSON message to connected clients. */
  broadcast: (msg: Record<string, unknown>) => void;
  /** Returns true when no real brain is available (basic scripted mode). */
  isBasicMode: () => boolean;
}

export interface StorySpriteView {
  id: string;
  name: string;
  slot: "left" | "center" | "right";
  emotion: StoryEmotion;
  speaking: boolean;
  imageUrl: string | null;
  blinkUrl: string | null;
  talkUrls: string[];
  altUrl: string | null;
}

export interface StoryClientState {
  storyId: string;
  title: string;
  subtitle?: string;
  protagonistName: string;
  speechPitch?: Record<string, number>;
  /** For the credits roll. */
  castNames: string[];
  settingLine: string;
  protagonistImageUrl: string | null;
  /** The first character's picture, whose face is the tab's icon while the story is on screen. */
  iconImageUrl: string | null;
  beatId: string;
  day: number;
  /** "Day N", or the story's own label for this beat's time. */
  when: string;
  timeOfDay: string;
  locationName: string;
  bgUrl: string | null;
  bgPlaceholder: string | null;
  cast: StorySpriteView[];
  speaker: string;
  speakerName: string;
  emotion: StoryEmotion;
  affection: Record<string, number>;
  affectionLabel: string;
  flags: string[];
  improvTurns: number;
  maxImprovTurns: number;
  divergenceScore: number;
  divergenceThreshold: number;
  /** False when the story keeps the Work mode suggestion away (then divergence is not shown). */
  workModeHandoff: boolean;
  suggestWorkMode: boolean;
  ending: { id: string; title: string } | null;
  endingImageUrl: string | null;
  /** The current scene's own picture, if it has one for this route. */
  sceneImageUrl: string | null;
  /** Which paragraphs of the newest scene have a picture (-1 the last one): the characters show on every other. */
  sceneShots: Array<{ at: number; url: string }>;
  /** The stage as it was before the newest reply moved on, shown until the reader reaches paragraph `at` of that reply. */
  before?: { at: number; day: number; when: string; timeOfDay: string; locationName: string; bgUrl: string | null; bgPlaceholder: string | null; cast: StorySpriteView[] };
  turns: StorySaveState["turns"];
  busy: boolean;
  slots: ReturnType<typeof listSaveSlots>;
}

const VALID_PACK = /^[a-z0-9][a-z0-9_-]{0,47}$/;

function resolvePackFrameUrl(pack: string, emotion: StoryEmotion, userPacksDir: string, bundledPacksDir: string): string | null {
  if (!VALID_PACK.test(pack)) return null;
  for (const root of [userPacksDir, bundledPacksDir]) {
    const dir = path.join(root, pack);
    if (!fs.existsSync(dir)) continue;
    for (const stem of [emotion, "neutral"]) {
      const full = path.join(dir, `${stem}.webp`);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        return `/pack-frame/${encodeURIComponent(pack)}/${encodeURIComponent(stem)}/full`;
      }
    }
  }
  return null;
}

type SpriteUrls = { imageUrl: string | null; blinkUrl: string | null; talkUrls: string[]; altUrl: string | null };
const NO_SPRITE: SpriteUrls = { imageUrl: null, blinkUrl: null, talkUrls: [], altUrl: null };

function resolvePackAnimationUrls(pack: string, emotion: StoryEmotion, userPacksDir: string, bundledPacksDir: string): SpriteUrls {
  const imageUrl = resolvePackFrameUrl(pack, emotion, userPacksDir, bundledPacksDir);
  if (!imageUrl || !VALID_PACK.test(pack)) return NO_SPRITE;
  let dir: string | null = null;
  for (const root of [userPacksDir, bundledPacksDir]) {
    const candidate = path.join(root, pack);
    if (fs.existsSync(candidate)) {
      dir = candidate;
      break;
    }
  }
  if (!dir) return { imageUrl, blinkUrl: null, talkUrls: [], altUrl: null };
  return animationUrls(
    emotion,
    (stem) => fs.existsSync(path.join(dir!, `${stem}.webp`)),
    (stem) => `/pack-frame/${encodeURIComponent(pack)}/${encodeURIComponent(stem)}/full`,
  );
}

/** The pictures of one sprite, whichever folder they come from: the emotion (or neutral), its blink, its talking set and a glance. */
function animationUrls(emotion: StoryEmotion, has: (stem: string) => boolean, urlOf: (stem: string) => string): SpriteUrls {
  if (!has(emotion) && !has("neutral")) return NO_SPRITE;
  const baseStem = has(emotion) ? emotion : "neutral";
  const imageUrl = urlOf(baseStem);
  const blinkUrl = has(`${baseStem}-blink`) ? urlOf(`${baseStem}-blink`) : has("neutral-blink") ? urlOf("neutral-blink") : null;
  const talkUrls: string[] = [];
  for (const n of [1, 2, 3]) {
    if (has(`${baseStem}-talk${n}`)) talkUrls.push(urlOf(`${baseStem}-talk${n}`));
  }
  if (!talkUrls.length) {
    for (const n of [1, 2, 3]) {
      if (has(`neutral-talk${n}`)) talkUrls.push(urlOf(`neutral-talk${n}`));
    }
  }
  const altStem: StoryEmotion = emotion === "thinking" ? "neutral" : "thinking";
  const altUrl = altStem !== baseStem && has(altStem) ? urlOf(altStem) : null;
  return { imageUrl, blinkUrl, talkUrls, altUrl };
}

export function createStoryService(deps: StoryServiceDeps) {
  let manifest: StoryManifest | null = null;
  let state: StorySaveState | null = null;
  let provider: Provider | null = null;
  let busy = false;
  let rawBuffer = "";
  /** The stage as it was before the newest reply moved on, for the page to show until its reader gets there. Not saved. */
  let arrival: { turn: number; at: number; stage: StorySaveState } | null = null;
  /** Whether the reply being written answers a line typed before the scene had finished: it cannot move the story. */
  let cutIn = false;
  /** Which request is current. Anything a brain says about an earlier one (stopped, replaced, closed) is ignored. */
  let request = 0;

  function resetProvider(): void {
    request++; // before close(), which reports "Stopped." to whoever was listening
    if (provider) {
      try {
        provider.close();
      } catch {}
      provider = null;
    }
    busy = false;
    rawBuffer = "";
  }

  /** What the stage shows for a state of the story: where it is and who is there. */
  function stageView(at: StorySaveState) {
    const state = at;
    const story = manifest!;
    const bgPath = state.bg ? resolveStoryBgPath(story.id, state.bg, deps.bundledStoriesDir, deps.userStoriesDir) : null;
    const bgUrl = bgPath && state.bg ? `/story-bg/${encodeURIComponent(story.id)}/${encodeURIComponent(state.bg)}` : null;
    const loc = story.locations[state.locationId];
    const bgPlaceholder = !bgUrl && state.bg ? (loc?.placeholderGradient ?? null) : null;
    const cast: StorySpriteView[] = state.cast.map((m) => {
      const char = story.characters.find((c) => c.id === m.id);
      const pack = char?.pack ?? "";
      // The story's own sprites first (the scene's look of the character, else their own); a picture pack only for one the story has none for.
      const ownSprites = (folder: string) =>
        animationUrls(
          m.emotion,
          (stem) => resolveStorySpritePath(story.id, folder, stem, deps.bundledStoriesDir, deps.userStoriesDir) !== null,
          (stem) => `/story-sprite/${encodeURIComponent(story.id)}/${encodeURIComponent(folder)}/${encodeURIComponent(stem)}`,
        );
      const looked = m.look ? ownSprites(m.look) : NO_SPRITE;
      const own = looked.imageUrl ? looked : ownSprites(m.id);
      const anim = own.imageUrl ? own : pack ? resolvePackAnimationUrls(pack, m.emotion, deps.userPacksDir, deps.bundledPacksDir) : NO_SPRITE;
      return {
        id: m.id,
        name: char?.name ?? m.id,
        slot: m.slot,
        emotion: m.emotion,
        speaking: state.speaker === m.id,
        ...anim,
      };
    });
    return { day: state.day, when: whenLabel(state), timeOfDay: state.timeOfDay, locationName: state.locationName, bgUrl, bgPlaceholder, cast };
  }

  function toClientState(): StoryClientState | null {
    if (!manifest || !state) return null;
    const now = stageView(state);
    const before = arrival && arrival.turn === state.turns.length - 1 ? { at: arrival.at, ...stageView(arrival.stage) } : undefined;
    const protagonistImageUrl = resolveStoryProtagonistPath(manifest.id, deps.bundledStoriesDir, deps.userStoriesDir)
      ? `/story-protagonist/${encodeURIComponent(manifest.id)}`
      : resolvePackFrameUrl(manifest.protagonist.pack, "neutral", deps.userPacksDir, deps.bundledPacksDir);
    const lead = manifest.characters[0];
    const iconImageUrl = !lead
      ? null
      : resolveStorySpritePath(manifest.id, lead.id, "neutral", deps.bundledStoriesDir, deps.userStoriesDir)
        ? `/story-sprite/${encodeURIComponent(manifest.id)}/${encodeURIComponent(lead.id)}/neutral`
        : lead.pack
          ? resolvePackFrameUrl(lead.pack, "neutral", deps.userPacksDir, deps.bundledPacksDir)
          : null;
    const endingImageUrl =
      state.ending && resolveStoryEndingPath(manifest.id, state.ending.id, deps.bundledStoriesDir, deps.userStoriesDir)
        ? `/story-ending/${encodeURIComponent(manifest.id)}/${encodeURIComponent(state.ending.id)}`
        : null;
    const beat = manifest.beats.find((b) => b.id === state!.beatId);
    const artId = beat ? beatArt(beat, state) : null;
    const sceneImageUrl =
      artId && resolveStoryScenePath(manifest.id, artId, deps.bundledStoriesDir, deps.userStoriesDir)
        ? `/story-scene/${encodeURIComponent(manifest.id)}/${encodeURIComponent(artId)}`
        : null;
    return {
      storyId: manifest.id,
      title: manifest.title,
      subtitle: manifest.subtitle,
      protagonistName: state.protagonistName,
      castNames: manifest.characters.map((c) => c.name),
      speechPitch: Object.fromEntries(manifest.characters.map((c) => [c.name, c.speechPitch ?? 1])),
      settingLine: [manifest.setting.town, manifest.setting.university].filter(Boolean).join(" & "),
      protagonistImageUrl,
      iconImageUrl,
      beatId: state.beatId,
      ...now,
      ...(before ? { before } : {}),
      speaker: state.speaker,
      speakerName: state.speakerName,
      emotion: state.emotion,
      affection: { ...state.affection },
      affectionLabel: manifest.affectionLabel,
      flags: [...state.flags],
      improvTurns: state.improvTurns,
      maxImprovTurns: manifest.maxImprovTurns,
      divergenceScore: state.divergenceScore,
      divergenceThreshold: manifest.divergenceThreshold,
      workModeHandoff: manifest.workModeHandoff,
      suggestWorkMode: state.suggestWorkMode,
      ending: state.ending,
      endingImageUrl,
      sceneImageUrl,
      // What the brain writes cannot be matched to a paragraph, so the picture goes with the last one of a scene's opening: the
      // moment it stops at. A reply to the player has none.
      sceneShots: sceneImageUrl && justArrived(state.turns, state.beatId) ? [{ at: -1, url: sceneImageUrl }] : [],
      turns: state.turns,
      busy,
      slots: listSaveSlots(deps.savesDir, manifest.id),
    };
  }

  function emitState(): void {
    const view = toClientState();
    if (view) deps.broadcast({ type: "story-state", state: view });
  }

  function emitCatalog(): void {
    deps.broadcast({ type: "story-catalog", stories: getCatalog() });
  }

  function handleProviderEvent(ev: ProviderEvent): void {
    if (ev.type === "delta") {
      rawBuffer += ev.text;
      const { text } = parseStoryOutput(rawBuffer);
      deps.broadcast({ type: "story-delta", text });
    } else if (ev.type === "done") {
      busy = false;
      const finished = rawBuffer;
      rawBuffer = "";
      if (manifest && state && finished.trim()) {
        const { text: reply, update, sceneAt } = parseStoryOutput(finished);
        const prev = state;
        // Cutting in is never a choice made: the character reacts where she is, whatever the tag says.
        if (cutIn) Object.assign(update, { choice: undefined, beat: undefined, ending: undefined, improv: false, diverge: false });
        state = applyStoryUpdate(manifest, state, update);
        let text = reply;
        arrival = null;
        if (text && state.beatId !== prev.beatId) {
          const split = splitScene(text, sceneAt, `${whenLabel(state)} · ${state.timeOfDay} · ${state.locationName}`);
          text = split.text;
          const speaker = state.speaker;
          const cast = prev.cast.map((m) => (m.id === speaker && update.emotion ? { ...m, emotion: update.emotion } : m));
          arrival = { turn: state.turns.length, at: split.at, stage: { ...prev, speaker, cast } };
        }
        if (text) {
          state.turns.push({
            role: "story",
            speaker: state.speaker,
            speakerName: state.speakerName,
            emotion: state.emotion,
            text,
            beatId: state.beatId,
            day: state.day,
            when: whenLabel(state),
            timeOfDay: state.timeOfDay,
            locationName: state.locationName,
            timestamp: Date.now(),
          });
        }
        writeSaveFile(deps.savesDir, manifest.id, "auto", state);
        keepEnding(prev);
      }
      emitState();
      emitCatalog();
    } else if (ev.type === "error") {
      busy = false;
      rawBuffer = "";
      deps.broadcast({ type: "story-error", message: ev.message });
      emitState();
    }
  }

  /**
   * A copy of the game as it reached an ending, which a new game does not overwrite: a story that continues this one can start from it.
   * One per ending; playing to the same ending again replaces it.
   */
  function keepEnding(prev: StorySaveState): void {
    if (!manifest || !state?.ending || prev.ending) return;
    const slot = `finished-${state.ending.id}`;
    if (isStoryId(slot)) writeSaveFile(deps.savesDir, manifest.id, slot, state);
  }

  function ensureProvider(): Provider {
    if (provider) return provider;
    const p = deps.createProvider(() => {
      if (!manifest || !state) return "";
      return buildStorySystemPrompt(manifest, state);
    });
    provider = p;
    return p;
  }

  function ask(text: string): void {
    const p = ensureProvider();
    const mine = ++request;
    p.send(text, (ev) => {
      if (mine !== request) return;
      // Story mode has no tools: say no at once, or the scene would wait for a card that is never shown.
      if (ev.type === "permission") return p.respondPermission(ev.request.id, "deny");
      handleProviderEvent(ev);
    });
  }

  function getCatalog(): StoryCatalogItem[] {
    return listStories(deps.bundledStoriesDir, deps.userStoriesDir, deps.savesDir);
  }

  /**
   * A new game. For a story that continues another, `carry` is "fresh" (also when it is missing) or the earlier story's save to start from.
   */
  function startNew(storyId: string, protagonistName?: string, carry?: string): { ok: true } | { ok: false; error: string } {
    if (deps.isBasicMode()) {
      return { ok: false, error: "Story mode needs a real brain (Claude Code, Antigravity, Grok Build, opencode, or Ollama)." };
    }
    const loaded = loadStory(storyId, deps.bundledStoriesDir, deps.userStoriesDir);
    if (!loaded) return { ok: false, error: `Story "${storyId}" was not found.` };
    const from = loaded.manifest.carryOver;
    const fresh = createCarriedStoryState(
      loaded.manifest,
      deps.savesDir,
      from ? carryFromTitle(from, deps.bundledStoriesDir, deps.userStoriesDir) : "",
      typeof carry === "string" && isStoryId(carry) ? carry : undefined,
      protagonistName,
    );
    if (!fresh) return { ok: false, error: "That save cannot start this story: it was not found, or it did not reach an ending this story continues from." };
    resetProvider();
    arrival = null;
    manifest = loaded.manifest;
    state = fresh;
    writeSaveFile(deps.savesDir, manifest.id, "auto", state);
    busy = true;
    rawBuffer = "";
    emitState();
    cutIn = false;
    ask(buildStoryTurnContext(manifest, state, true));
    return { ok: true };
  }

  function resume(storyId: string, slot = "auto"): { ok: true } | { ok: false; error: string } {
    const loaded = loadStory(storyId, deps.bundledStoriesDir, deps.userStoriesDir);
    if (!loaded) return { ok: false, error: `Story "${storyId}" was not found.` };
    const saved = loadSaveFile(deps.savesDir, storyId, slot);
    if (!saved) return { ok: false, error: `Save "${slot}" was not found for "${storyId}".` };
    resetProvider();
    arrival = null;
    manifest = loaded.manifest;
    state = saved;
    writeSaveFile(deps.savesDir, manifest.id, "auto", state);
    emitState();
    return { ok: true };
  }

  function send(playerText: string, interrupting = false): { ok: true } | { ok: false; error: string } {
    if (deps.isBasicMode()) {
      return { ok: false, error: "Story mode needs a real brain (Claude Code, Antigravity, Grok Build, opencode, or Ollama)." };
    }
    if (!manifest || !state) return { ok: false, error: "No story is currently running." };
    if (busy) return { ok: false, error: "Wait for the current scene to finish (or press Stop)." };
    const trimmed = playerText.trim();
    if (!trimmed) return { ok: false, error: "Type what you want to say or do." };
    // Built before the line joins the transcript, so the brain reads it once.
    const ctx = buildStoryTurnContext(manifest, state, false, interrupting);
    cutIn = interrupting;
    state.turns.push({
      role: "player",
      speaker: "protagonist",
      speakerName: state.protagonistName,
      emotion: "neutral",
      text: trimmed,
      beatId: state.beatId,
      day: state.day,
      when: whenLabel(state),
      timeOfDay: state.timeOfDay,
      locationName: state.locationName,
      timestamp: Date.now(),
    });
    writeSaveFile(deps.savesDir, manifest.id, "auto", state);
    busy = true;
    rawBuffer = "";
    emitState();
    ask(`${ctx}\n\n${state.protagonistName}: ${trimmed}`);
    return { ok: true };
  }

  function stop(): void {
    if (!busy) return;
    // Closing rather than interrupting: a brain that is still starting cannot be interrupted, and would deliver the scene anyway.
    // The next message starts a fresh one, which is given the recent transcript.
    resetProvider();
    emitState();
  }

  function saveSlot(slot: string): { ok: true } | { ok: false; error: string } {
    if (!manifest || !state) return { ok: false, error: "No active story to save." };
    if (!isStoryId(slot) || slot === "auto") return { ok: false, error: "Invalid save slot name." };
    writeSaveFile(deps.savesDir, manifest.id, slot, state);
    emitState();
    emitCatalog();
    return { ok: true };
  }

  function deleteSlot(storyId: string, slot: string): boolean {
    const ok = deleteSaveFile(deps.savesDir, storyId, slot);
    emitState();
    emitCatalog();
    return ok;
  }

  function onBrainChanged(): void {
    // Switching brains resets the isolated Story provider cleanly while keeping the current save state.
    resetProvider();
    emitState();
  }

  function statusSummary(): string {
    if (!manifest || !state) return "No story is currently active. Switch to the Story tab to pick one.";
    const aff = Object.entries(state.affection)
      .map(([k, v]) => `${k}: ${v}`)
      .join(", ");
    const flags = state.flags.length ? state.flags.join(", ") : "none";
    return `${manifest.title} — ${whenLabel(state)} · ${state.timeOfDay} · ${state.locationName} (beat: ${state.beatId}). Protagonist: ${state.protagonistName}. ${manifest.affectionLabel}: ${aff}. Flags: ${flags}. Improv: ${state.improvTurns}/${manifest.maxImprovTurns}${manifest.workModeHandoff ? `, Divergence: ${state.divergenceScore}/${manifest.divergenceThreshold}` : ""}.`;
  }

  function close(): void {
    resetProvider();
  }

  return {
    getCatalog,
    getClientState: toClientState,
    startNew,
    resume,
    send,
    stop,
    saveSlot,
    deleteSlot,
    onBrainChanged,
    statusSummary,
    resolveBg: (storyId: string, bgId: string) => resolveStoryBgPath(storyId, bgId, deps.bundledStoriesDir, deps.userStoriesDir),
    resolveProtagonist: (storyId: string) => resolveStoryProtagonistPath(storyId, deps.bundledStoriesDir, deps.userStoriesDir),
    resolveEnding: (storyId: string, endingId: string) => resolveStoryEndingPath(storyId, endingId, deps.bundledStoriesDir, deps.userStoriesDir),
    resolveScene: (storyId: string, artId: string) => resolveStoryScenePath(storyId, artId, deps.bundledStoriesDir, deps.userStoriesDir),
    resolveSprite: (storyId: string, charId: string, stem: string) =>
      resolveStorySpritePath(storyId, charId, stem, deps.bundledStoriesDir, deps.userStoriesDir),
    close,
  };
}
