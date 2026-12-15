import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyStoryUpdate,
  buildStorySystemPrompt,
  buildStoryTurnContext,
  createInitialStoryState,
  deleteSaveFile,
  listSaveSlots,
  listStories,
  loadSaveFile,
  loadStory,
  parseStoryOutput,
  splitScene,
  normalizeStory,
  resolveStoryBgPath,
  resolveStoryScenePath,
  resolveStorySpritePath,
  writeSaveFile,
  type StoryManifest,
} from "../src/story.ts";

import { createStoryService } from "../src/story-service.ts";
import { storyFileKind } from "../src/story-archive.ts";
import { beatArt, justArrived, paragraphs, takePictures } from "../public/story-rules.js";
import type { Provider, ProviderEvent } from "../src/providers/types.ts";

const BUNDLED_STORIES = fileURLToPath(new URL("../stories", import.meta.url));
const BUNDLED_PACKS = fileURLToPath(new URL("../packs", import.meta.url));

describe("story engine", () => {
  it("loads the bundled Minazuki 3-day university-town scenario with valid beats and branches", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anaico-story-test-"));
    try {
      const loaded = loadStory("university-town", BUNDLED_STORIES, tmp);
      assert.ok(loaded);
      const { manifest } = loaded;
      assert.equal(manifest.title, "Autumn at Minazuki");
      assert.equal(manifest.characters.length, 2);
      const beatIds = new Set(manifest.beats.map((b) => b.id));
      assert.ok(beatIds.has(manifest.startBeat));
      // Every branch nextBeat must point to an existing beat
      for (const beat of manifest.beats) {
        assert.ok(manifest.locations[beat.locationId], `location ${beat.locationId} exists`);
        for (const br of beat.branches) {
          assert.ok(beatIds.has(br.nextBeat), `branch target ${br.nextBeat} exists`);
        }
      }
      // All 3 endings exist
      const endings = manifest.beats.filter((b) => b.ending).map((b) => b.ending!.id);
      assert.deepEqual(endings.sort(), ["franzi", "risa", "solo"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("parses and strips [story ...] tags, clamps affection, tracks improv & divergence, and suggests Work mode", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anaico-story-tag-"));
    try {
      const loaded = loadStory("university-town", BUNDLED_STORIES, tmp)!;
      let state = createInitialStoryState(loaded.manifest, "Haruto");
      assert.equal(state.protagonistName, "Haruto");
      assert.equal(state.beatId, "day1_station");

      // Streaming partial tag is stripped cleanly
      const partial = parseStoryOutput("*Autumn air fills the plaza.*\nRisa smiles.\n[story beat=day1_cam");
      assert.equal(partial.text, "*Autumn air fills the plaza.*\nRisa smiles.");
      // The tag comes first in a reply, so a stream shows none of it, however little of it has arrived.
      for (const start of ["[", "[st", "[story", "[story choice=1 bea"]) assert.equal(parseStoryOutput(start).text, "", start);
      assert.equal(parseStoryOutput("[story choice=1 beat=day1_campus]\n*Leaves drift.*").text, "*Leaves drift.*");
      assert.match(buildStorySystemPrompt(loaded.manifest, state), /first line of every reply/);

      // Full tag advances beat and clamps out-of-range affection
      const parsed = parseStoryOutput(
        '*Leaves drift across the stone steps.*\n"Welcome to Minazuki," Franzi says.\n[story beat=day1_campus speaker=franzi emotion=happy franzi=+9 flag=met_franzi]',
      );
      assert.ok(!parsed.text.includes("[story"));
      assert.equal(parsed.update.beat, "day1_campus");
      assert.equal(parsed.update.affection.franzi, 2, "clamped to +2 max per turn");

      state = applyStoryUpdate(loaded.manifest, state, parsed.update);
      assert.equal(state.beatId, "day1_campus");
      assert.equal(state.speakerName, "Franzi");
      assert.equal(state.affection.franzi, 2);
      assert.ok(state.flags.includes("met_franzi"));

      // Improv + far divergence triggers suggestWorkMode
      for (let i = 0; i < 3; i++) {
        const imp = parseStoryOutput('You head into the mountains.\n[story speaker=narrator bg=none improv=true]');
        state = applyStoryUpdate(loaded.manifest, state, imp.update);
      }
      assert.equal(state.bg, null, "bg=none falls back to transparent default");
      assert.equal(state.improvTurns, 3);
      assert.equal(state.suggestWorkMode, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("persists auto-save and manual save slots and resolves backgrounds from user or bundled dirs", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anaico-story-save-"));
    const userStories = path.join(tmp, "stories");
    const savesDir = path.join(tmp, "saves");
    try {
      const loaded = loadStory("university-town", BUNDLED_STORIES, userStories)!;
      const state = createInitialStoryState(loaded.manifest, "Ren");
      writeSaveFile(savesDir, "university-town", "auto", state);
      writeSaveFile(savesDir, "university-town", "slot-1", state);

      assert.ok(loadSaveFile(savesDir, "university-town", "auto"));
      assert.equal(listSaveSlots(savesDir, "university-town").length, 1);

      const catalog = listStories(BUNDLED_STORIES, userStories, savesDir);
      assert.equal(catalog.length, 1);
      assert.equal(catalog[0].hasAutoSave, true);
      assert.equal(catalog[0].coverBg, "/story-bg/university-town/station-plaza", "resolves bundled cover background");

      // A user background override wins over the bundled one
      const bgDir = path.join(userStories, "university-town", "backgrounds");
      fs.mkdirSync(bgDir, { recursive: true });
      const bgFile = path.join(bgDir, "station-plaza.webp");
      fs.writeFileSync(bgFile, "fakewebp");
      assert.equal(resolveStoryBgPath("university-town", "station-plaza", BUNDLED_STORIES, userStories), bgFile);

      // Prompt includes anti-AI-tells rules and current beat context
      const sys = buildStorySystemPrompt(loaded.manifest, state);
      assert.match(sys, /negative parallelism/i);
      assert.match(sys, /Work mode/);
      const ctx = buildStoryTurnContext(loaded.manifest, state, true);
      assert.match(ctx, /day1_station/);

      assert.equal(deleteSaveFile(savesDir, "university-town", "slot-1"), true);
      assert.equal(listSaveSlots(savesDir, "university-town").length, 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("drives a full isolated Story session through createStoryService with streaming, placeholders, and save/load", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anaico-story-svc-"));
    const userStories = path.join(tmp, "stories");
    const savesDir = path.join(tmp, "saves");
    const userPacks = path.join(tmp, "frames");
    const events: Array<Record<string, unknown>> = [];
    const replies = [
      '*Crisp autumn air greets you at the station.*\n"Welcome to Minazuki!"\n[story beat=day1_station speaker=risa emotion=shy]',
      '*Ginkgo leaves drift along the avenue.*\n"So you transferred from Tokyo," Franzi says.\n[story beat=day1_campus speaker=franzi emotion=neutral franzi=+1 flag=met_franzi]',
      '*You wander off the main road.*\n[story speaker=narrator bg=none improv=true diverge=true]',
    ];
    let replyIdx = 0;
    let closedCount = 0;

    const fakeProvider = (): Provider => ({
      name: "fake",
      canUseTools: false,
      busy: false,
      sessionId: null,
      configure() {},
      send(_text: string, onEvent: (ev: ProviderEvent) => void) {
        const full = replies[replyIdx++] ?? "";
        onEvent({ type: "delta", text: full.slice(0, Math.floor(full.length / 2)) });
        onEvent({ type: "delta", text: full.slice(Math.floor(full.length / 2)) });
        onEvent({ type: "done" });
      },
      interrupt() {
        return false;
      },
      respondPermission() {},
      reset() {},
      close() {
        closedCount++;
      },
    });

    const svc = createStoryService({
      bundledStoriesDir: BUNDLED_STORIES,
      userStoriesDir: userStories,
      savesDir,
      bundledPacksDir: BUNDLED_PACKS,
      userPacksDir: userPacks,
      isBasicMode: () => false,
      broadcast: (msg) => events.push(msg),
      createProvider: () => fakeProvider(),
    });

    try {
      const start = svc.startNew("university-town", "Kaito");
      assert.equal(start.ok, true);
      let st = svc.getClientState()!;
      assert.equal(st.protagonistName, "Kaito");
      assert.equal(st.beatId, "day1_station");
      assert.equal(st.bgUrl, "/story-bg/university-town/station-plaza");
      assert.equal(st.protagonistImageUrl, "/story-protagonist/university-town");
      assert.match(st.iconImageUrl ?? "", /\/pack-frame\/risa-dress\/neutral\/full$/, "the first character's face for the tab");
      assert.ok(st.cast[0].imageUrl?.includes("/pack-frame/risa-dress/"), "resolves bundled Risa sprite");
      assert.equal(st.turns.length, 1);

      // Save to slot-1 before advancing
      assert.equal(svc.saveSlot("slot-1").ok, true);

      // Advance to Day 1 Campus (both Risa and Franzi on stage)
      assert.equal(svc.send("Let's walk up to campus.").ok, true);
      st = svc.getClientState()!;
      assert.equal(st.beatId, "day1_campus");
      assert.equal(st.cast.length, 2);
      assert.equal(st.affection.franzi, 1);
      assert.equal(st.cast.find((c) => c.id === "franzi")?.speaking, true);
      assert.equal(st.cast.find((c) => c.id === "risa")?.speaking, false);

      // Improvise with bg=none and diverge=true
      assert.equal(svc.send("I'm taking a train to Hokkaido instead.").ok, true);
      st = svc.getClientState()!;
      assert.equal(st.bgUrl, null);
      assert.equal(st.bgPlaceholder, null, "bg=none falls back to transparent default");
      assert.equal(st.suggestWorkMode, true);
      assert.match(svc.statusSummary(), /Kaito/);

      // Load slot-1 restores Day 1 Station cleanly
      assert.equal(svc.resume("university-town", "slot-1").ok, true);
      st = svc.getClientState()!;
      assert.equal(st.beatId, "day1_station");
      assert.equal(st.suggestWorkMode, false);

      svc.onBrainChanged();
      assert.ok(closedCount >= 1);
    } finally {
      svc.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("story files and brains that misbehave", () => {
  const writeStory = (root: string, id: string, body: unknown) => {
    fs.mkdirSync(path.join(root, id), { recursive: true });
    fs.writeFileSync(path.join(root, id, "story.json"), JSON.stringify(body));
  };

  it("reads a sparse story.json with defaults, skips a broken one, and ignores a broken save", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anaico-story-bad-"));
    try {
      const user = path.join(tmp, "stories");
      const saves = path.join(tmp, "saves");
      writeStory(user, "sparse", { format: 1, id: "sparse", title: "Sparse", beats: [{ id: "a" }, null, 3], characters: [{ id: "mio" }, { id: "beat" }, "x"] });
      writeStory(user, "broken", { format: 1, id: "broken", title: "No beats", beats: [null] });
      writeStory(user, "nothing", null);
      fs.mkdirSync(path.join(saves, "sparse"), { recursive: true });
      fs.writeFileSync(path.join(saves, "sparse", "auto.json"), '{"beatId":"a"}');
      const items = listStories(path.join(tmp, "none"), user, saves);
      assert.deepEqual(items.map((i) => i.id), ["sparse"]);
      assert.equal(items[0].hasAutoSave, false);
      const { manifest } = loadStory("sparse", path.join(tmp, "none"), user)!;
      assert.deepEqual(manifest.characters.map((c) => c.id), ["mio"]);
      const state = createInitialStoryState(manifest);
      const prompt = buildStorySystemPrompt(manifest, state);
      assert.match(prompt, /speaker=<mio\|narrator>/);
      assert.doesNotMatch(prompt, /risa|franzi|Minazuki|undefined/i);
      assert.doesNotMatch(prompt, /age 0/, "an age the story does not give is left out");
      assert.doesNotMatch(buildStoryTurnContext(manifest, state, true), /undefined/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("keeps a stopped or replaced scene out, and refuses tool requests", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anaico-story-stop-"));
    try {
      const listeners: ((ev: ProviderEvent) => void)[] = [];
      const denied: string[] = [];
      const sent: Record<string, unknown>[] = [];
      const make = (): Provider => {
        let mine: ((ev: ProviderEvent) => void) | null = null;
        return {
          name: "fake",
          canUseTools: false,
          sessionId: null,
          busy: false,
          send(_text, listener) {
            mine = listener;
            listeners.push(listener);
          },
          respondPermission: (id, decision) => void denied.push(`${id}:${decision}`),
          configure() {},
          reset() {},
          interrupt: () => false,
          close: () => mine?.({ type: "error", message: "Stopped." }),
        };
      };
      const service = createStoryService({
        bundledStoriesDir: BUNDLED_STORIES,
        userStoriesDir: path.join(tmp, "stories"),
        savesDir: path.join(tmp, "saves"),
        bundledPacksDir: BUNDLED_PACKS,
        userPacksDir: path.join(tmp, "frames"),
        createProvider: make,
        broadcast: (msg) => void sent.push(msg),
        isBasicMode: () => false,
      });
      const errors = () => sent.filter((m) => m.type === "story-error");

      service.startNew("university-town");
      service.startNew("university-town");
      assert.deepEqual(errors(), [], "replacing a scene in progress is not an error");

      service.stop();
      listeners.at(-1)!({ type: "delta", text: "late [story franzi=+2]" });
      listeners.at(-1)!({ type: "done" });
      assert.equal(service.getClientState()!.turns.length, 0);
      assert.equal(service.getClientState()!.affection.franzi, 0);
      assert.deepEqual(errors(), []);

      service.send("Hello there");
      listeners.at(-1)!({ type: "permission", request: { id: "p1", tool: "web", summary: "x", input: {} } });
      assert.deepEqual(denied, ["p1:deny"]);
      service.close();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("ships with the installer", () => {
    const stage = fs.readFileSync(fileURLToPath(new URL("../app/scripts/stage.mjs", import.meta.url)), "utf8");
    assert.match(stage, /for \(const item of \[[^\]]*"stories"/);
  });
});

describe("stories with conditions, anytime endings and their own sprites", () => {
  /** A small story shaped like the Year One one: a choice that only opens with enough trust, two choices to one beat, a bad end. */
  const raw = {
    format: 1,
    id: "trust",
    title: "Trust",
    medium: "interactive fan-fiction visual novel",
    rules: ["The characters are eleven: friendship and rivalry only."],
    affectionLabel: "Trust",
    workModeHandoff: false,
    protagonist: { defaultName: "Harry", fixedName: true },
    characters: [{ id: "dra", name: "Dra" }, { id: "her", name: "Her" }],
    flags: ["noted_free"],
    locations: { hall: { name: "Hall" } },
    anytimeEndings: [
      { beat: "bad_end", when: "the player runs off alone into danger" },
      { beat: "lesson", when: "this is not an ending beat, so it is dropped" },
    ],
    beats: [
      {
        id: "meet",
        when: "31 July 1991",
        locationId: "hall",
        branches: [
          { intent: "kind", nextBeat: "lesson", affection: { dra: 2 }, setFlags: ["was_kind"] },
          { intent: "cold", nextBeat: "lesson", affection: { her: 1 } },
        ],
      },
      {
        id: "lesson",
        when: "September 1991",
        locationId: "hall",
        branches: [
          { intent: "race her", nextBeat: "race", requires: { flags: ["was_kind"], minAffection: { dra: 2 } }, setFlags: ["raced"] },
          { intent: "chase her", nextBeat: "chase" },
        ],
      },
      { id: "race", locationId: "hall", branches: [] },
      { id: "chase", locationId: "hall", branches: [] },
      { id: "bad_end", locationId: "hall", ending: { id: "expelled", title: "Expelled" }, branches: [] },
    ],
  };
  const manifest = (): StoryManifest => normalizeStory(structuredClone(raw), "trust")!;
  const tag = (body: string) => parseStoryOutput(`Text.\n[story ${body}]`).update;

  it("reads the new fields and keeps an anytime ending only when it points at an ending beat", () => {
    const m = manifest();
    assert.equal(m.protagonist.fixedName, true);
    assert.equal(m.affectionLabel, "Trust");
    assert.equal(m.workModeHandoff, false);
    assert.deepEqual(m.anytimeEndings.map((e) => e.beat), ["bad_end"]);
    assert.deepEqual(m.beats[1].branches[0].requires, { flags: ["was_kind"], minAffection: { dra: 2 } });
    const state = createInitialStoryState(m, "Draco");
    assert.equal(state.protagonistName, "Harry", "a fixed name is not the player's to change");
    assert.equal(state.when, "31 July 1991");
    const old = normalizeStory({ format: 1, id: "old", title: "Old", beats: [{ id: "a" }] }, "old")!;
    assert.equal(old.medium, "interactive Japanese visual novel");
    assert.equal(old.workModeHandoff, true);
    assert.equal(createInitialStoryState(old).when, "Day 1");
  });

  it("applies the choice's own effects, and opens a conditional choice only when it holds", () => {
    const m = manifest();
    let state = createInitialStoryState(m);
    // Two choices lead to "lesson": without a number neither one's effects are assumed, only the brain's own (clamped) judgement.
    const ambiguous = applyStoryUpdate(m, state, tag("beat=lesson dra=+1"));
    assert.equal(ambiguous.beatId, "lesson");
    assert.deepEqual(ambiguous.affection, { dra: 1, her: 0 });
    assert.deepEqual(ambiguous.flags, []);

    // choice=1 applies the story's numbers, which win over the brain's for that character.
    state = applyStoryUpdate(m, state, tag("choice=1 beat=lesson dra=-2 her=+1"));
    assert.equal(state.beatId, "lesson");
    assert.equal(state.when, "September 1991");
    assert.deepEqual(state.affection, { dra: 2, her: 1 });
    assert.deepEqual(state.flags, ["was_kind"]);

    const ctx = buildStoryTurnContext(m, state, false);
    assert.match(ctx, /choice=1: .*"race her" -> beat=race/);
    assert.match(ctx, /choice=2: .*"chase her" -> beat=chase/);
    assert.match(ctx, /Trust: dra:2, her:1/);
    assert.match(ctx, /the player runs off alone into danger -> beat=bad_end/);
    assert.doesNotMatch(ctx, /Divergence/);
    const raced = applyStoryUpdate(m, state, tag("choice=1 beat=race"));
    assert.equal(raced.beatId, "race");
    assert.ok(raced.flags.includes("raced"));

    // Without the trust, the race is closed: its beat is not reached, and choice=1 is now the chase.
    const cold = applyStoryUpdate(m, createInitialStoryState(m), tag("choice=2 beat=lesson"));
    assert.equal(applyStoryUpdate(m, cold, tag("beat=race")).beatId, "lesson");
    assert.doesNotMatch(buildStoryTurnContext(m, cold, false), /race her/);
    assert.equal(applyStoryUpdate(m, cold, tag("choice=1")).beatId, "chase");
    // A choice number that does not match the beat named with it is not a move.
    assert.equal(applyStoryUpdate(m, cold, tag("choice=1 beat=race")).beatId, "lesson");
  });

  it("gives the brain the direction of every scene the next reply may open", () => {
    const m = manifest();
    for (const b of m.beats) b.direction = `Direction of ${b.id}.`;
    const state = createInitialStoryState(m);
    // The opening writes only its own scene.
    const opening = buildStoryTurnContext(m, state, true);
    assert.match(opening, /Direction of meet\./);
    assert.match(opening, /Begin your reply with the \[story \.\.\.\] tag[^\n]*$/);
    assert.doesNotMatch(opening, /Direction of lesson\./);

    // After that, the reply that moves on is the one that writes the new scene, so its direction has to be there already.
    const ctx = buildStoryTurnContext(m, state, false);
    assert.match(ctx, /already on screen.*Direction of meet\./);
    assert.match(ctx, /beat=lesson \(.*\): Direction of lesson\./);
    assert.match(ctx, /beat=bad_end \(.*\): Direction of bad_end\./);
    assert.doesNotMatch(ctx, /Direction of race\./, "not reachable from here");
    assert.equal(ctx.match(/Direction of lesson\./g)?.length, 1, "two choices lead there; it is given once");

    // A closed choice does not give its scene away.
    const cold = applyStoryUpdate(m, state, tag("choice=2 beat=lesson"));
    assert.doesNotMatch(buildStoryTurnContext(m, cold, false), /Direction of race\./);
  });

  it("refuses jumps and flags that would open a condition, and ends only through an ending beat", () => {
    const m = manifest();
    const state = createInitialStoryState(m);
    assert.equal(applyStoryUpdate(m, state, tag("beat=chase")).beatId, "meet", "not a choice of this beat");
    const named = applyStoryUpdate(m, state, tag("flag=was_kind,noted_free,met_owl"));
    assert.deepEqual(named.flags, ["noted_free", "met_owl"], "was_kind is tested by a condition, so only a choice sets it");
    const quiet = applyStoryUpdate(m, state, tag("ending=nope"));
    assert.equal(quiet.ending, null);

    const bad = applyStoryUpdate(m, state, tag("ending=expelled"));
    assert.equal(bad.beatId, "bad_end");
    assert.deepEqual(bad.ending, { id: "expelled", title: "Expelled" });
    assert.equal(applyStoryUpdate(m, state, tag("beat=bad_end")).ending?.id, "expelled");
    assert.equal(applyStoryUpdate(m, bad, tag("beat=meet")).beatId, "bad_end", "an ending is not left by a tag");

    for (let i = 0; i < 5; i++) assert.equal(applyStoryUpdate(m, state, tag("improv=true diverge=true")).suggestWorkMode, false);
  });

  it("puts the story's medium and rules in the prompt, without the Work mode handoff when the story turns it off", () => {
    const m = manifest();
    const prompt = buildStorySystemPrompt(m, createInitialStoryState(m));
    assert.match(prompt, /for an interactive fan-fiction visual novel titled "Trust"/);
    assert.match(prompt, /## Rules of this story\n- The characters are eleven/);
    assert.match(prompt, /31 July 1991/);
    assert.match(prompt, /choice=<n>/);
    assert.doesNotMatch(prompt, /Work mode|diverge=|Japanese/);
  });

  it("draws a character from the story's own sprites before any picture pack, and refuses names that are not sprite names", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anaico-story-sprites-"));
    try {
      const user = path.join(tmp, "stories");
      fs.mkdirSync(path.join(user, "trust", "sprites", "dra"), { recursive: true });
      const beats = raw.beats.map((b, i) => (i === 0 ? { ...b, cast: [{ id: "her", slot: "left", look: "her-robes" }] } : b));
      fs.writeFileSync(path.join(user, "trust", "story.json"), JSON.stringify({ ...raw, beats, characters: [{ id: "dra", name: "Dra", pack: "risa-dress" }, { id: "her", name: "Her", pack: "risa-dress" }] }));
      fs.mkdirSync(path.join(user, "trust", "sprites", "her-robes"), { recursive: true });
      fs.writeFileSync(path.join(user, "trust", "sprites", "her-robes", "neutral.webp"), "x");
      for (const stem of ["neutral", "neutral-blink", "neutral-talk1", "thinking"]) fs.writeFileSync(path.join(user, "trust", "sprites", "dra", `${stem}.webp`), "x");
      fs.writeFileSync(path.join(user, "trust", "secret.webp"), "x");

      assert.ok(resolveStorySpritePath("trust", "dra", "neutral", BUNDLED_STORIES, user));
      for (const [c, stem] of [["dra", "../../secret"], ["..", "neutral"], ["dra", "secret"], ["dra", "neutral.webp"], ["dra", "happy-talk9"]]) {
        assert.equal(resolveStorySpritePath("trust", c, stem, BUNDLED_STORIES, user), null, `${c}/${stem}`);
      }

      const svc = createStoryService({
        bundledStoriesDir: BUNDLED_STORIES,
        userStoriesDir: user,
        savesDir: path.join(tmp, "saves"),
        bundledPacksDir: BUNDLED_PACKS,
        userPacksDir: path.join(tmp, "frames"),
        isBasicMode: () => false,
        broadcast: () => {},
        createProvider: (): Provider => ({
          name: "fake",
          canUseTools: false,
          busy: false,
          sessionId: null,
          configure() {},
          send(_t, on) {
            on({ type: "delta", text: "*A hall.*\n[story speaker=dra emotion=happy]" });
            on({ type: "done" });
          },
          interrupt: () => false,
          respondPermission() {},
          reset() {},
          close() {},
        }),
      });
      try {
        assert.equal(svc.startNew("trust", "Someone else").ok, true);
        const st = svc.getClientState()!;
        assert.equal(st.protagonistName, "Harry");
        assert.equal(st.when, "31 July 1991");
        assert.equal(st.affectionLabel, "Trust");
        assert.equal(st.turns[0].when, "31 July 1991");
        const dra = st.cast.find((c) => c.id === "dra")!;
        assert.equal(dra.imageUrl, "/story-sprite/trust/dra/neutral", "happy is missing, so neutral; and the story's own, not the pack");
        assert.equal(dra.blinkUrl, "/story-sprite/trust/dra/neutral-blink");
        assert.deepEqual(dra.talkUrls, ["/story-sprite/trust/dra/neutral-talk1"]);
        assert.equal(dra.altUrl, "/story-sprite/trust/dra/thinking");
        assert.equal(st.cast.find((c) => c.id === "her")!.imageUrl, "/story-sprite/trust/her-robes/neutral", "the scene's look of a character");
        assert.equal(svc.resolveSprite("trust", "dra", "neutral-blink"), path.join(user, "trust", "sprites", "dra", "neutral-blink.webp"));
        const item = svc.getCatalog().find((i) => i.id === "trust")!;
        assert.equal(item.fixedProtagonistName, true);
        assert.equal(item.autoSaveSummary?.when, "31 July 1991");
        assert.match(svc.statusSummary(), /31 July 1991 .* Trust: dra: 0/);
        assert.doesNotMatch(svc.statusSummary(), /Divergence/);
        assert.equal(st.workModeHandoff, false);
      } finally {
        svc.close();
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("a scene's own picture", () => {
  const story = (art: unknown) =>
    normalizeStory({ format: 1, id: "art", title: "Art", beats: [{ id: "door", locationId: "hall", direction: "A door.", art }] }, "art")!.beats[0];
  const state = (...flags: string[]) => ({ flags, affection: {} });

  it("is a name, or a name with others for the routes where it would be wrong", () => {
    assert.deepEqual(story("door").art, { id: "door" });
    const beat = story({ id: "door", variants: [{ requires: { flags: ["alone"] }, id: "door-alone" }, { requires: { flags: ["dark"] }, id: "" }] });
    assert.equal(beatArt(beat, state()), "door");
    assert.equal(beatArt(beat, state("alone")), "door-alone");
    assert.equal(beatArt(beat, state("dark")), null);
  });

  it("drops names that are not file names, and variants that would always win or hide the picture by mistake", () => {
    assert.equal(story("../door").art, undefined);
    assert.equal(story({ id: "../door" }).art, undefined);
    const beat = story({ id: "door", variants: [{ id: "other" }, { requires: { flags: ["alone"] }, id: "../x" }] });
    assert.deepEqual(beat.art, { id: "door", variants: undefined });
    assert.equal(beatArt(story(undefined), state()), null);
  });

  it("comes up first until the player has answered in the scene", () => {
    const turns = [
      { role: "player", beatId: "yard" },
      { role: "story", beatId: "door" },
    ];
    assert.equal(justArrived(turns, "door"), true);
    assert.equal(justArrived([...turns, { role: "player", beatId: "door" }, { role: "story", beatId: "door" }], "door"), false);
    assert.equal(justArrived([], "door"), true);
  });

  it("goes with the paragraph that is marked with it, and the marks are not part of the text", () => {
    const { text, marks } = takePictures("*A hall.*\n\n[picture door] *The door.*\n\nShe waits.\n\n[picture Dog] **Ron:** \"Look!\"\n\n[picture gone]   ");
    assert.equal(text, "*A hall.*\n\n*The door.*\n\nShe waits.\n\n**Ron:** \"Look!\"");
    assert.deepEqual(marks, [{ at: 1, id: "door" }, { at: 3, id: "dog" }]);
    assert.equal(paragraphs(text).length, 4);
    assert.deepEqual(takePictures("A [picture door] inside a line.\n[picture ../x] No.").marks, []);
  });

  it("goes with the last paragraph of a scene's opening, and not with a reply to the player", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "story-shots-"));
    const user = path.join(tmp, "stories");
    fs.mkdirSync(path.join(user, "art", "scenes"), { recursive: true });
    fs.writeFileSync(path.join(user, "art", "scenes", "door.webp"), "x");
    fs.writeFileSync(path.join(user, "art", "story.json"), JSON.stringify({ format: 1, id: "art", title: "Art", beats: [{ id: "a", locationId: "hall", direction: "A door.", art: "door" }] }));
    const provider = {
      name: "fake",
      canUseTools: false,
      busy: false,
      sessionId: null,
      configure() {},
      send(_text: string, onEvent: (ev: ProviderEvent) => void) {
        onEvent({ type: "delta", text: "A door.\n\nIt waits.\n[story speaker=narrator]" });
        onEvent({ type: "done" });
      },
      interrupt: () => false,
      respondPermission() {},
      reset() {},
      close() {},
    } as Provider;
    const svc = createStoryService({
      bundledStoriesDir: BUNDLED_STORIES,
      userStoriesDir: user,
      savesDir: path.join(tmp, "saves"),
      bundledPacksDir: BUNDLED_PACKS,
      userPacksDir: path.join(tmp, "frames"),
      isBasicMode: () => false,
      broadcast: () => {},
      createProvider: () => provider,
    });
    try {
      assert.equal(svc.startNew("art", "Kai").ok, true);
      assert.deepEqual(svc.getClientState()!.sceneShots, [{ at: -1, url: "/story-scene/art/door" }]);
      assert.equal(svc.send("I knock.").ok, true);
      assert.deepEqual(svc.getClientState()!.sceneShots, []);
      assert.equal(svc.getClientState()!.sceneImageUrl, "/story-scene/art/door");
    } finally {
      svc.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("is found in the story's scenes folder, and may be in a downloaded story", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "story-art-"));
    fs.mkdirSync(path.join(dir, "art", "scenes"), { recursive: true });
    fs.writeFileSync(path.join(dir, "art", "scenes", "door.webp"), "x");
    assert.equal(resolveStoryScenePath("art", "door", dir, dir), path.join(dir, "art", "scenes", "door.webp"));
    assert.equal(resolveStoryScenePath("art", "window", dir, dir), null);
    assert.equal(resolveStoryScenePath("art", "../door", dir, dir), null);
    assert.equal(storyFileKind("scenes/door.webp"), "image");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("a reply that moves on, and a line that cuts in", () => {
  it("takes the brain's [scene] line out and keeps a heading in its place", () => {
    const parsed = parseStoryOutput("[story choice=1]\n*Pins click.*\n\n[scene]\n*The train rattles.*");
    assert.equal(parsed.text, "*Pins click.*\n\n*The train rattles.*");
    assert.equal(parsed.sceneAt, 1);
    for (const partial of ["*Pins.*\n[sce", "*Pins.*\n[scene]"]) assert.equal(parseStoryOutput(partial).text, "*Pins.*", partial);
    const marked = splitScene(parsed.text, parsed.sceneAt, "1 September · The train");
    assert.equal(marked.at, 1);
    assert.equal(paragraphs(marked.text)[1], "[scene 1 September · The train]");
    assert.equal(splitScene("A.\nB.\nC.", undefined, "Later").at, 2, "with no mark, before the last paragraph");
    assert.equal(splitScene("Only.", undefined, "Later").at, 0);
  });

  it("holds the old stage for the page until the new scene's heading, and does not move for a line that cut in", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anaico-story-cutin-"));
    const asked: string[] = [];
    let reply = "*A station.*";
    try {
      const svc = createStoryService({
        bundledStoriesDir: BUNDLED_STORIES,
        userStoriesDir: path.join(tmp, "stories"),
        savesDir: path.join(tmp, "saves"),
        bundledPacksDir: BUNDLED_PACKS,
        userPacksDir: path.join(tmp, "frames"),
        isBasicMode: () => false,
        broadcast: () => {},
        createProvider: (): Provider => ({
          name: "fake",
          canUseTools: false,
          busy: false,
          sessionId: null,
          configure() {},
          send(text, on) {
            asked.push(text);
            on({ type: "delta", text: reply });
            on({ type: "done" });
          },
          interrupt: () => false,
          respondPermission() {},
          reset() {},
          close() {},
        }),
      });
      try {
        assert.equal(svc.startNew("university-town", "Kaito").ok, true);
        const first = svc.getClientState()!;

        reply = "[story beat=day1_campus]\n*You nod.*\n[scene]\n*The campus.*";
        assert.equal(svc.send("a question", true).ok, true);
        const stayed = svc.getClientState()!;
        assert.equal(stayed.beatId, "day1_station", "a line that cut in is not a choice made");
        assert.equal(stayed.before, undefined);
        assert.match(asked.at(-1)!, /cut in before this scene had finished/);
        assert.doesNotMatch(asked.at(-1)!, /Open choices from this beat/);
        assert.doesNotMatch(stayed.turns.at(-1)!.text, /\[scene/);

        assert.equal(svc.send("let's go to the campus").ok, true);
        const moved = svc.getClientState()!;
        assert.equal(moved.beatId, "day1_campus");
        assert.match(asked.at(-1)!, /Open choices from this beat/);
        assert.deepEqual(paragraphs(moved.turns.at(-1)!.text).map((l) => l.startsWith("[scene ")), [false, true, false]);
        assert.equal(moved.before!.at, 1);
        assert.equal(moved.before!.locationName, first.locationName);
        assert.equal(moved.before!.bgUrl, first.bgUrl);
        assert.notEqual(moved.locationName, first.locationName);
      } finally {
        svc.close();
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
