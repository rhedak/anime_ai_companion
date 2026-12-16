import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { buildStorySystemPrompt, carrySaves, createCarriedStoryState, listSaveSlots, listStories, loadStory, writeSaveFile, type StorySaveState } from "../src/story.ts";
import { createStoryService } from "../src/story-service.ts";
import { carryOverOf } from "../public/story-rules.js";
import type { Provider, ProviderEvent } from "../src/providers/types.ts";
// @ts-expect-error: plain JavaScript with no types of its own
import { createDemoStory } from "../demo/story-demo.js";
import { removeDir } from "./helpers/platform.ts";

/** Two stories: "one", with two good endings and a bad one, and "two", which continues it. */
function stories() {
  const one = {
    format: 1,
    id: "one",
    title: "Year One",
    protagonist: { defaultName: "Harry", fixedName: true },
    characters: [
      { id: "dra", name: "Draconia" },
      { id: "ron", name: "Ron" },
    ],
    locations: { hall: { name: "Hall" } },
    startBeat: "a",
    beats: [
      {
        id: "a",
        locationId: "hall",
        cast: [{ id: "dra" }],
        summary: "Start.",
        script: { text: "Hello." },
        branches: [
          { intent: "Shake her hand", label: "Shake her hand.", nextBeat: "good", affection: { dra: 3, ron: -1 }, setFlags: ["shook_hand", "seeker"] },
          { intent: "Refuse", label: "Refuse.", nextBeat: "rivals", setFlags: ["refused"] },
          { intent: "Fall", label: "Fall.", nextBeat: "bad" },
        ],
      },
      { id: "good", locationId: "hall", cast: [], summary: "Good.", script: { text: "Friends." }, ending: { id: "friends", title: "Friends" }, branches: [] },
      { id: "rivals", locationId: "hall", cast: [], summary: "Rivals.", script: { text: "Rivals." }, ending: { id: "rivals", title: "Rivals" }, branches: [] },
      { id: "bad", locationId: "hall", cast: [], summary: "Bad.", script: { text: "Expelled." }, ending: { id: "expelled", title: "Expelled" }, branches: [] },
    ],
  };
  const two = {
    format: 1,
    id: "two",
    title: "Year Two",
    protagonist: { defaultName: "Harry", fixedName: true },
    characters: [
      { id: "dra", name: "Draconia" },
      { id: "ron", name: "Ron" },
      { id: "new", name: "Newcomer" },
    ],
    locations: { train: { name: "Train" } },
    startBeat: "s",
    carryOver: {
      from: "one",
      title: "Year One (not installed)",
      prefix: "y1_",
      endings: ["friends", "rivals"],
      flags: ["shook_hand", "refused"],
      affection: ["dra", "ron"],
      fresh: { label: "Start fresh (the book's path)", ending: "rivals", endingTitle: "Rivals", flags: ["refused"], affection: { ron: 1 } },
      recap: [
        { requires: { flags: ["y1_shook_hand"] }, text: "Harry shook her hand on the train." },
        { requires: { flags: ["y1_refused"] }, text: "Harry refused her hand." },
        { requires: { minAffection: { dra: 3 } }, text: "She trusts him." },
      ],
    },
    beats: [
      {
        id: "s",
        locationId: "train",
        cast: [{ id: "dra" }],
        summary: "September.",
        script: { text: "Back on the train.", also: [{ requires: { flags: ["y1_friends"] }, text: "She saved you a seat." }] },
        branches: [],
      },
    ],
  };
  return { one, two };
}

/** A save of "one" at an ending. */
function finished(ending: { id: string; title: string }, flags: string[], affection: Record<string, number>, updatedAt: number): StorySaveState {
  return {
    storyId: "one",
    protagonistName: "Harry",
    beatId: ending.id,
    day: 1,
    timeOfDay: "Day",
    locationId: "hall",
    locationName: "Hall",
    bg: null,
    cast: [],
    speaker: "narrator",
    speakerName: "Narrator",
    emotion: "neutral",
    affection,
    flags,
    improvTurns: 0,
    divergenceScore: 0,
    suggestWorkMode: false,
    ending,
    turns: [],
    updatedAt,
  };
}

function folders() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anaico-story-carry-"));
  const userStories = path.join(tmp, "stories");
  const savesDir = path.join(tmp, "saves");
  for (const [id, story] of Object.entries(stories())) {
    fs.mkdirSync(path.join(userStories, id), { recursive: true });
    fs.writeFileSync(path.join(userStories, id, "story.json"), JSON.stringify(story));
  }
  return { tmp, userStories, savesDir, empty: path.join(tmp, "none") };
}

describe("a story that continues another", () => {
  it("reads carryOver, and starts fresh or from a finished save with its flags, values and recap", () => {
    const { tmp, userStories, savesDir, empty } = folders();
    try {
      const two = loadStory("two", empty, userStories)!.manifest;
      assert.equal(two.carryOver?.from, "one");
      assert.equal(loadStory("one", empty, userStories)!.manifest.carryOver, null);
      assert.equal(carryOverOf({ id: "x", carryOver: { from: "x" } }), null, "a story cannot continue itself");

      writeSaveFile(savesDir, "one", "finished-friends", finished({ id: "friends", title: "Friends" }, ["shook_hand", "seeker"], { dra: 3, ron: -1 }, 200));
      writeSaveFile(savesDir, "one", "slot-1", finished({ id: "friends", title: "Friends" }, ["shook_hand", "seeker"], { dra: 3, ron: -1 }, 200));
      writeSaveFile(savesDir, "one", "auto", finished({ id: "expelled", title: "Expelled" }, [], { dra: 0, ron: 0 }, 300));
      writeSaveFile(savesDir, "one", "slot-2", { ...finished({ id: "rivals", title: "Rivals" }, ["refused"], { dra: -1, ron: 2 }, 100), ending: null });

      const saves = carrySaves(savesDir, two.carryOver!);
      assert.deepEqual(
        saves.map((s) => s.key),
        ["finished-friends"],
        "only saves at an ending the story takes, one of each game, the kept copy of the ending first",
      );
      assert.deepEqual(
        listSaveSlots(savesDir, "one").map((s) => s.slot).sort(),
        ["slot-1", "slot-2"],
        "the kept copy of an ending is not a slot",
      );

      const carried = createCarriedStoryState(two, savesDir, "Year One", "finished-friends")!;
      assert.deepEqual(carried.flags.sort(), ["y1_friends", "y1_shook_hand"], "only the listed flags, with the prefix, and the ending");
      assert.deepEqual(carried.affection, { dra: 3, ron: -1, new: 0 });
      assert.deepEqual(carried.carried, {
        from: "one",
        fromTitle: "Year One",
        fresh: false,
        ending: { id: "friends", title: "Friends" },
        recap: ["Harry shook her hand on the train.", "She trusts him."],
      });
      const prompt = buildStorySystemPrompt(two, carried);
      assert.match(prompt, /## Before this story\nThis story continues "Year One"\. The player's own game of it ended as "Friends"/);
      assert.match(prompt, /- Harry shook her hand on the train\.\n- She trusts him\./);

      const fresh = createCarriedStoryState(two, savesDir, "Year One", "fresh")!;
      assert.deepEqual(fresh.flags.sort(), ["y1_refused", "y1_rivals"]);
      assert.deepEqual(fresh.affection, { dra: 0, ron: 1, new: 0 });
      assert.equal(fresh.carried?.fresh, true);
      assert.deepEqual(fresh.carried?.recap, ["Harry refused her hand."]);
      assert.match(buildStorySystemPrompt(two, fresh), /The player started fresh: take it that it ended as "Rivals"\./);
      assert.deepEqual(createCarriedStoryState(two, savesDir, "Year One", undefined)!.flags.sort(), ["y1_refused", "y1_rivals"], "no answer is fresh");

      const capped = { ...two, carryOver: { ...two.carryOver!, cap: 2 } };
      assert.deepEqual(createCarriedStoryState(capped, savesDir, "Year One", "finished-friends")!.affection, { dra: 2, ron: -1, new: 0 }, "nothing above the cap");
      assert.deepEqual(carrySaves(savesDir, capped.carryOver)[0].affection, { dra: 2, ron: -1 }, "the question shows what would come over");
      assert.equal(carryOverOf({ id: "two", carryOver: { from: "one", cap: 2 } })?.cap, 2);
      assert.equal(carryOverOf({ id: "two", carryOver: { from: "one" } })?.cap, null);

      assert.equal(createCarriedStoryState(two, savesDir, "Year One", "auto"), null, "a bad ending does not carry");
      assert.equal(createCarriedStoryState(two, savesDir, "Year One", "slot-2"), null, "an unfinished game does not carry");
      assert.equal(createCarriedStoryState(two, savesDir, "Year One", "slot-9"), null);

      const item = listStories(empty, userStories, savesDir).find((s) => s.id === "two")!;
      assert.equal(item.carryOver?.fromTitle, "Year One", "the earlier story's own title when it is here");
      assert.equal(item.carryOver?.freshEnding, "Rivals");
      assert.deepEqual(item.carryOver?.freshAffection, { ron: 1 });
      assert.equal(item.carryOver?.saves.length, 1);
      assert.equal(listStories(empty, userStories, savesDir).find((s) => s.id === "one")!.carryOver, undefined);
    } finally {
      removeDir(tmp);
    }
  });

  it("keeps a copy of each ending reached, and a new game of the next story starts from it", () => {
    const { tmp, userStories, savesDir, empty } = folders();
    const replies = ["[story choice=1 beat=good speaker=dra emotion=happy]\nShe shakes it.\n[scene]\nFriends at last.", "[story ending=friends]\nThe end.", "Back on the train."];
    const fake = (): Provider => ({
      name: "fake",
      canUseTools: false,
      busy: false,
      sessionId: null,
      configure() {},
      send(_text: string, onEvent: (ev: ProviderEvent) => void) {
        onEvent({ type: "delta", text: replies.shift() ?? "" });
        onEvent({ type: "done" });
      },
      interrupt: () => false,
      respondPermission() {},
      reset() {},
      close() {},
    });
    const prompts: string[] = [];
    const svc = createStoryService({
      bundledStoriesDir: empty,
      userStoriesDir: userStories,
      savesDir,
      bundledPacksDir: empty,
      userPacksDir: empty,
      isBasicMode: () => false,
      broadcast: () => {},
      createProvider: (persona) => {
        const p = fake();
        const send = p.send;
        p.send = (text, onEvent) => {
          prompts.push(persona({} as never));
          send(text, onEvent);
        };
        return p;
      },
    });
    try {
      // "one" has no brain-written opening here; the first reply above is the answer to the player's line.
      replies.unshift("Hello.");
      assert.equal(svc.startNew("one").ok, true);
      assert.equal(svc.send("I shake her hand.").ok, true);
      assert.equal(svc.getClientState()?.ending?.id, "friends");
      assert.ok(fs.existsSync(path.join(savesDir, "one", "finished-friends.json")), "the ending is kept");

      // A new game of "one" overwrites the auto-save, not the kept ending.
      replies.unshift("Hello again.");
      assert.equal(svc.startNew("one").ok, true);
      assert.equal(svc.getClientState()?.ending, null);
      assert.equal(svc.getCatalog().find((s) => s.id === "two")?.carryOver?.saves[0]?.key, "finished-friends");

      assert.equal(svc.startNew("two", undefined, "auto").ok, false, "an unfinished game cannot start it");
      assert.equal(svc.startNew("two", undefined, "finished-friends").ok, true);
      const st = svc.getClientState()!;
      assert.deepEqual(st.affection, { dra: 3, ron: -1, new: 0 });
      assert.ok(st.flags.includes("y1_shook_hand") && st.flags.includes("y1_friends"));
      assert.match(prompts.at(-1)!, /## Before this story/);
    } finally {
      svc.close();
      removeDir(tmp);
    }
  });
});

describe("the demo carries a finished game into the next story", () => {
  it("keeps each ending, asks on a link, and starts fresh or from the save", async () => {
    const stored = new Map<string, string>();
    const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => stored.get(k) ?? null,
        setItem: (k: string, v: string) => void stored.set(k, v),
        removeItem: (k: string) => void stored.delete(k),
        key: (i: number) => [...stored.keys()][i] ?? null,
        get length() {
          return stored.size;
        },
      },
    });
    try {
      const { one, two } = stories();
      const sent: any[] = [];
      const ctl = createDemoStory({ storiesPromise: Promise.resolve([one, two]), packsPromise: Promise.resolve({}), out: (m: any) => sent.push(m) });
      const last = () => [...sent].reverse().find((m) => m.type === "story-state")?.state;
      const catalog = () => [...sent].reverse().find((m) => m.type === "story-catalog");

      // With no finished game, a link starts fresh.
      assert.equal(await ctl.openFromLink("two"), null);
      assert.deepEqual(last().flags.sort(), ["y1_refused", "y1_rivals"]);
      assert.deepEqual(last().affection, { dra: 0, ron: 1, new: 0 });

      await ctl.handle({ type: "story-start", storyId: "one" });
      await ctl.handle({ type: "story-choose", index: 0 });
      assert.equal(last().ending.id, "friends");
      assert.ok(stored.has("demoStory:one:finished-friends"));
      await ctl.handle({ type: "story-start", storyId: "one" });
      await ctl.handle({ type: "story-choose", index: 2 });
      assert.equal(last().ending.id, "expelled");

      await ctl.handle({ type: "story-catalog" });
      const item = catalog().stories.find((s: any) => s.id === "two");
      assert.deepEqual(
        item.carryOver.saves.map((s: any) => s.key),
        ["finished-friends"],
      );
      assert.equal(item.carryOver.fromTitle, "Year One");

      // With no game of its own to go back to, a link to Year Two now asks, because a finished Year One is here.
      stored.delete("demoStory:two:auto");
      sent.length = 0;
      assert.equal(await ctl.openFromLink("two"), null);
      assert.equal(catalog()?.ask, "two", "the link asks on the story's card");
      assert.equal(last(), undefined, "and starts nothing");

      await ctl.handle({ type: "story-start", storyId: "two", carry: "finished-expelled" });
      assert.equal(sent.at(-1).type, "story-error", "a bad ending does not carry");
      await ctl.handle({ type: "story-start", storyId: "two", carry: "finished-friends" });
      assert.deepEqual(last().affection, { dra: 3, ron: -1, new: 0 });
      assert.match(last().turns.at(-1).text, /She saved you a seat\./, "the scene's lines follow the carried flags");
    } finally {
      if (before) Object.defineProperty(globalThis, "localStorage", before);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
