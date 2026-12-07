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

const BUNDLED_STORIES = fileURLToPath(new URL("../stories", import.meta.url));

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
      assert.equal(catalog[0].coverBg, null, "graceful fallback when no background file exists");

      // Add a user background and confirm resolution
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
});
