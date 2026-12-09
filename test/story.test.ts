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
  resolveStoryBgPath,
  writeSaveFile,
} from "../src/story.ts";

import { createStoryService } from "../src/story-service.ts";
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
