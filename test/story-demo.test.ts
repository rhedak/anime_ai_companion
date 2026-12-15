import assert from "node:assert/strict";
import { describe, it } from "node:test";
// @ts-expect-error: plain JavaScript with no types of its own
import { createDemoStory, remoteStoryAssets, wantedStoryFromSearch } from "../demo/story-demo.js";
import { normalizeStory } from "../src/story.ts";

/** A small story in the shape `normalizeStory` gives, with conditions, its own text and labels, and a fixed protagonist. */
function story() {
  const raw = {
    format: 1,
    id: "trial",
    title: "Trial",
    affectionLabel: "Trust",
    protagonist: { defaultName: "Harry", fixedName: true, pack: "" },
    characters: [{ id: "dra", name: "Draconia", pack: "" }],
    locations: { shop: { name: "Shop" }, hall: { name: "Hall" } },
    startBeat: "a",
    beats: [
      {
        id: "a",
        when: "31 July 1991",
        locationId: "shop",
        cast: [{ id: "dra", slot: "center", look: "dra-robes" }],
        summary: "The brain's summary.",
        script: { speaker: "dra", emotion: "happy", text: "Hello, {name}." },
        branches: [
          { intent: "Be kind", label: "Be kind to her.", nextBeat: "b", affection: { dra: 2 }, setFlags: ["kind"] },
          { intent: "Be cold", nextBeat: "b" },
          { intent: "Only for friends", label: "A friend's choice.", nextBeat: "b", requires: { minAffection: { dra: 2 } } },
        ],
      },
      {
        id: "b",
        when: "September 1991",
        locationId: "hall",
        cast: [{ id: "dra", slot: "center" }],
        summary: "Hall.",
        script: {
          text: "Plain text.",
          variants: [{ requires: { flags: ["kind"] }, text: "Kind text." }],
          also: [
            { requires: { flags: ["kind"] }, text: "She remembers." },
            { requires: { flags: ["cold"] }, text: "She does not." },
            { requires: { minAffection: { dra: 2 } }, before: true, text: "Earlier." },
          ],
        },
        branches: [
          { intent: "Together", label: "Go together.", reply: "She falls in beside {name} without a word.", nextBeat: "end", requires: { minAffection: { dra: 2 } } },
          { intent: "Alone", label: "Go alone.", nextBeat: "end", requires: { maxAffection: { dra: 1 } } },
        ],
      },
      { id: "end", day: 2, timeOfDay: "Night", locationId: "hall", cast: [], summary: "End.", script: { text: "[picture gate] The gate.\n\nThe end." }, ending: { id: "end", title: "The End" }, branches: [] },
    ],
  };
  const s = normalizeStory(raw, "trial");
  assert.ok(s);
  return s;
}

function harness() {
  const sent: any[] = [];
  const assets = { backgrounds: {}, endings: {}, scenes: { trial: ["gate"] }, protagonist: null, protagonists: { trial: "stories/trial/protagonist.webp" }, sprites: { trial: { dra: { neutral: "s/dra/neutral.webp", happy: "s/dra/happy.webp", "happy-blink": "s/dra/happy-blink.webp" }, "dra-robes": { neutral: "s/dra-robes/neutral.webp" } } } };
  const ctl = createDemoStory({ storiesPromise: Promise.resolve([story()]), packsPromise: Promise.resolve({}), storyAssetsPromise: Promise.resolve(assets), out: (m: any) => sent.push(m) });
  const last = () => [...sent].reverse().find((m) => m.type === "story-state")?.state;
  return { ctl, sent, last };
}

describe("the demo's Story mode follows a story's own rules", () => {
  it("shows only open choices, the story's own text, sprites and dates, and keeps a fixed name", async () => {
    const { ctl, sent, last } = harness();
    await ctl.handle({ type: "story-catalog" });
    assert.equal(sent.find((m) => m.type === "story-catalog").stories[0].fixedProtagonistName, true);
    await ctl.handle({ type: "story-start", storyId: "trial", protagonistName: "Someone" });
    const s = last();
    assert.equal(s.protagonistName, "Harry");
    assert.equal(s.when, "31 July 1991");
    assert.equal(s.affectionLabel, "Trust");
    assert.equal(s.workModeHandoff, false);
    assert.equal(s.protagonistImageUrl, "stories/trial/protagonist.webp");
    assert.equal(s.turns.at(-1).text, "Hello, Harry.");
    assert.equal(s.turns.at(-1).speakerName, "Draconia");
    assert.deepEqual(
      s.choices.map((c: any) => [c.index, c.label]),
      [
        [0, "Be kind to her."],
        [1, "Be cold"],
      ],
    );
    assert.equal(s.cast[0].imageUrl, "s/dra-robes/neutral.webp", "the scene's look wins, with the folder's neutral for a missing emotion");
    assert.equal(s.cast[0].blinkUrl, null);
  });

  it("refuses a closed choice, and a choice's trust and flags open the next ones", async () => {
    const { ctl, last } = harness();
    await ctl.handle({ type: "story-start", storyId: "trial" });
    await ctl.handle({ type: "story-choose", index: 2 });
    assert.equal(last().beatId, "a", "a closed choice is not taken");
    await ctl.handle({ type: "story-choose", index: 0 });
    const s = last();
    assert.equal(s.beatId, "b");
    assert.equal(s.when, "September 1991");
    assert.equal(s.affection.dra, 2);
    assert.equal(s.turns.at(-1).text, "Earlier.\n\nKind text.\n\nShe remembers.");
    assert.deepEqual(
      s.choices.map((c: any) => c.label),
      ["Go together."],
    );
    assert.equal(s.cast[0].imageUrl, "s/dra/neutral.webp", "a missing emotion falls back to neutral");
  });

  it("the cold path gets the plain text and the other choice", async () => {
    const { ctl, last } = harness();
    await ctl.handle({ type: "story-start", storyId: "trial" });
    await ctl.handle({ type: "story-choose", index: 1 });
    const s = last();
    assert.equal(s.turns.at(-2).text, "Be cold");
    assert.equal(s.turns.at(-1).text, "Plain text.");
    assert.deepEqual(
      s.choices.map((c: any) => [c.index, c.label]),
      [[1, "Go alone."]],
    );
    await ctl.handle({ type: "story-choose", index: 1 });
    assert.equal(last().ending.id, "end");
    assert.equal(last().turns.at(-1).text, "The gate.\n\nThe end.", "a choice with no reply goes straight to the scene");
    assert.equal(last().before, undefined);
  });

  it("a choice's reply answers it in the old scene, then the new scene starts under its heading", async () => {
    const { ctl, last } = harness();
    await ctl.handle({ type: "story-start", storyId: "trial" });
    await ctl.handle({ type: "story-choose", index: 0 });
    await ctl.handle({ type: "story-choose", index: 0 });
    const s = last();
    assert.equal(s.turns.at(-2).text, "Go together.");
    assert.equal(s.turns.at(-1).text, "She falls in beside Harry without a word.\n\n[scene Day 2 · Night · Hall]\n\nThe gate.\n\nThe end.");
    assert.deepEqual(
      s.sceneShots.map((x: any) => x.at),
      [2],
      "the scene's picture keeps its paragraph",
    );
    assert.equal(s.turns.at(-1).speakerName, "Narrator", "the answer does not stand under the next scene's speaker");
    assert.equal(s.before.at, 1, "the old stage stays until the reader reaches the heading");
    assert.equal(s.before.when, "September 1991");
    assert.equal(s.before.locationName, "Hall");
    assert.deepEqual(
      s.before.cast.map((m: any) => m.id),
      ["dra"],
    );
    assert.deepEqual(s.cast, []);
    await ctl.handle({ type: "story-start", storyId: "trial" });
    assert.equal(last().before, undefined, "a new game has no stage to hold");
  });
});

describe("the demo's stories to download", () => {
  it("lists the site's stories only when asked, downloads one on request, and shows its pictures from the site", async () => {
    const site = "https://packs.example/sub/";
    const remote = {
      format: 1,
      id: "far",
      title: "Far",
      protagonist: { defaultName: "Harry", fixedName: true, pack: "" },
      characters: [{ id: "dra", name: "Draconia", pack: "" }],
      locations: { hall: { name: "Hall", bg: "hall" } },
      startBeat: "a",
      beats: [{ id: "a", locationId: "hall", cast: [{ id: "dra", slot: "center" }], summary: "Hall.", script: { speaker: "dra", text: "Hi." }, branches: [] }],
    };
    const fetched: string[] = [];
    const files: Record<string, unknown> = {
      [`${site}stories.json`]: { format: 1, stories: [{ id: "far", title: "Far", version: "2", notice: "Fan work.", sizes: { archiveBytes: 900, filesBytes: 800 } }, { id: "../bad", title: "Bad" }, { id: "trial", title: "Clash" }] },
      [`${site}stories/far/story.json`]: remote,
      [`${site}stories/far/files.json`]: ["story.json", "NOTICE.md", "backgrounds/hall.png", "sprites/dra/neutral.webp", "sprites/dra/../../x.webp", "protagonist.png"],
    };
    const fetchJson = async (url: string): Promise<unknown> => {
      fetched.push(url);
      if (!(url in files)) throw new Error("404");
      return files[url];
    };
    const sent: any[] = [];
    const ctl = createDemoStory({ storySite: site, fetchJson, storiesPromise: Promise.resolve([story()]), packsPromise: Promise.resolve({}), out: (m: any) => sent.push(m) });
    await ctl.handle({ type: "story-catalog" });
    assert.equal(fetched.length, 0, "opening the picker fetches nothing");

    await ctl.handle({ type: "story-remote" });
    const list = sent.findLast((m) => m.type === "story-remote").stories;
    assert.deepEqual(
      list.map((s: any) => [s.id, s.host, s.bytes, s.installed, s.blocked]),
      [
        ["far", "packs.example", 800, null, false],
        ["trial", "packs.example", 0, null, true],
      ],
    );
    assert.equal(list[0].notice, "Fan work.");

    await ctl.handle({ type: "story-install", storyId: "far" });
    assert.equal(sent.findLast((m) => m.type === "story-install-progress").phase, "done");
    assert.deepEqual(
      sent.findLast((m) => m.type === "story-catalog").stories.map((s: any) => s.id),
      ["trial", "far"],
    );
    assert.equal(sent.findLast((m) => m.type === "story-remote").stories[0].installed, "2");

    await ctl.handle({ type: "story-start", storyId: "far" });
    const s = sent.findLast((m) => m.type === "story-state").state;
    assert.equal(s.bgUrl, `${site}stories/far/backgrounds/hall.png`);
    assert.equal(s.cast[0].imageUrl, `${site}stories/far/sprites/dra/neutral.webp`);
    assert.equal(s.protagonistImageUrl, `${site}stories/far/protagonist.png`);
    assert.ok(fetched.every((u) => u.startsWith(site)), "nothing outside the site is fetched");

    await ctl.handle({ type: "story-install", storyId: "trial" });
    assert.equal(sent.findLast((m) => m.type === "story-install-progress").phase, "error", "a bundled story is never replaced");
  });
});

describe("the demo's link to a story (?story=…)", () => {
  const site = "https://packs.example/";
  const far = {
    format: 1,
    id: "far",
    title: "Far",
    protagonist: { defaultName: "Harry", fixedName: true, pack: "" },
    characters: [{ id: "dra", name: "Draconia", pack: "" }],
    locations: { hall: { name: "Hall" } },
    startBeat: "a",
    beats: [
      { id: "a", locationId: "hall", cast: [], summary: "Start.", branches: [{ intent: "Go on", nextBeat: "b" }] },
      { id: "b", locationId: "hall", cast: [], summary: "Middle.", branches: [{ intent: "Finish", nextBeat: "z" }] },
      { id: "z", locationId: "hall", cast: [], summary: "End.", ending: { id: "z", title: "The End" }, branches: [] },
    ],
  };
  const listed = { format: 1, stories: [{ id: "far", title: "Far", version: "1", notice: "Fan work.", aiMade: true, sizes: { archiveBytes: 900 } }] };

  function visit(files: Record<string, unknown>) {
    const sent: any[] = [];
    const fetched: string[] = [];
    const progress: any[] = [];
    const ctl = createDemoStory({
      storySite: site,
      fetchJson: async (url: string): Promise<unknown> => {
        fetched.push(url);
        if (!(url in files)) throw new Error("offline");
        return files[url];
      },
      storiesPromise: Promise.resolve([story()]),
      packsPromise: Promise.resolve({}),
      out: (m: any) => sent.push(m),
    });
    const opened = () => sent.findLast((m) => m.type === "story-state" && m.open)?.state;
    return { ctl, sent, fetched, progress, opened, open: (id: string) => ctl.openFromLink(id, (p: unknown) => progress.push(p)) };
  }

  it("reads only the shape of a story id from the address", () => {
    assert.equal(wantedStoryFromSearch("?story=Malfoid-Year1"), "malfoid-year1");
    assert.equal(wantedStoryFromSearch("?pack=x&story=far"), "far");
    for (const bad of ["", "?story=", "?story=../x", "?story=a%20b", "?character=franzi"]) assert.equal(wantedStoryFromSearch(bad), "", bad);
  });

  it("downloads at once, goes straight in, and later continues where the visitor left off", async () => {
    const stored = new Map<string, string>();
    const before = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } });
    try {
      const files = { [`${site}stories.json`]: listed, [`${site}stories/far/story.json`]: far, [`${site}stories/far/files.json`]: ["story.json"] };
      const first = visit(files);
      assert.equal(await first.open("far"), null);
      assert.deepEqual(first.progress, [{ phase: "download", name: "Far", host: "packs.example" }]);
      assert.equal(first.opened().beatId, "a");
      assert.equal(first.opened().protagonistName, "Harry");
      assert.equal(first.opened().notice, "Fan work. Its pictures were made with an image model.", "the notice the download card would have shown");
      await first.ctl.handle({ type: "story-choose", index: 0 });

      const again = visit(files);
      assert.equal(await again.open("far"), null);
      assert.deepEqual(again.progress, [], "already here: nothing to download");
      assert.equal(again.opened().beatId, "b", "continued, not restarted");

      const offline = visit({});
      assert.equal(await offline.open("far"), null, "the kept copy plays when the site cannot be reached");
      assert.equal(offline.opened().beatId, "b");
      await offline.ctl.handle({ type: "story-choose", index: 0 });

      const after = visit(files);
      await after.open("far");
      assert.equal(after.opened().beatId, "a", "after an ending the link starts afresh");

      const newer = visit({ ...files, [`${site}stories.json`]: { format: 1, stories: [{ ...listed.stories[0], version: "2" }] } });
      await newer.open("far");
      assert.equal(newer.progress.length, 1, "a newer version is fetched");
    } finally {
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: before });
    }
  });

  it("starts a story that came with the demo without fetching anything, and says why when there is nothing to open", async () => {
    const here = visit({});
    assert.equal(await here.open("trial"), null);
    assert.deepEqual(here.fetched, []);
    assert.equal(here.opened().beatId, "a");

    const unknown = visit({ [`${site}stories.json`]: listed });
    assert.match((await unknown.open("nobody"))!, /no story called "nobody"/);
    assert.equal(unknown.opened(), undefined);

    const down = visit({});
    assert.match((await down.open("far"))!, /could not be downloaded from packs\.example/);
  });
});

describe("the demo and a scene's own picture", () => {
  it("shows the picture of a scene, from a bundled or a downloaded story", async () => {
    const assets = remoteStoryAssets("https://example.test/stories/art/", ["story.json", "scenes/door.webp", "endings/end.webp"]);
    assert.deepEqual(assets.scenes, ["door"]);
    assert.deepEqual(assets.endings, ["end"]);

    const sent: any[] = [];
    const manifest = normalizeStory({ format: 1, id: "art", title: "Art", beats: [{ id: "a", locationId: "hall", art: "door", script: { text: "A door." } }] }, "art")!;
    const ctl = createDemoStory({
      storiesPromise: Promise.resolve([manifest]),
      packsPromise: Promise.resolve({}),
      storyAssetsPromise: Promise.resolve({ backgrounds: {}, endings: {}, scenes: { art: ["door"] }, protagonist: null }),
      out: (m: any) => sent.push(m),
    });
    await ctl.handle({ type: "story-start", storyId: "art" });
    const state = sent.findLast((m) => m.type === "story-state").state;
    assert.match(state.sceneImageUrl, /stories\/art\/scenes\/door\.webp$/);
    assert.deepEqual(state.sceneShots, [{ at: -1, url: state.sceneImageUrl }]);
  });

  it("reads a plain picture name in a story that was not normalised, as a downloaded one is", async () => {
    const written = normalizeStory({ format: 1, id: "art", title: "Art", beats: [{ id: "a", locationId: "hall", script: { text: "A door." } }] }, "art")!;
    const manifest = { ...written, beats: [{ ...written.beats[0], art: "door" }] } as any;
    const sent: any[] = [];
    const ctl = createDemoStory({
      storiesPromise: Promise.resolve([manifest]),
      packsPromise: Promise.resolve({}),
      storyAssetsPromise: Promise.resolve({ backgrounds: {}, endings: {}, scenes: { art: ["door"] }, protagonist: null }),
      out: (m: any) => sent.push(m),
    });
    await ctl.handle({ type: "story-start", storyId: "art" });
    const state = sent.findLast((m) => m.type === "story-state").state;
    assert.match(state.sceneImageUrl, /stories\/art\/scenes\/door\.webp$/);
  });

  it("puts a picture on each marked paragraph, and drops one whose file is missing", async () => {
    const manifest = normalizeStory({ format: 1, id: "art", title: "Art", beats: [{ id: "a", locationId: "hall", art: "door", script: { text: "A hall.\n\n[picture dog] A dog.\n\n[picture cat] A cat." } }] }, "art")!;
    const sent: any[] = [];
    const ctl = createDemoStory({
      storiesPromise: Promise.resolve([manifest]),
      packsPromise: Promise.resolve({}),
      storyAssetsPromise: Promise.resolve({ backgrounds: {}, endings: {}, scenes: { art: ["door", "dog"] }, protagonist: null }),
      out: (m: any) => sent.push(m),
    });
    await ctl.handle({ type: "story-start", storyId: "art" });
    const state = sent.findLast((m) => m.type === "story-state").state;
    assert.equal(state.turns.at(-1).text, "A hall.\n\nA dog.\n\nA cat.");
    assert.deepEqual(state.sceneShots.map((s: any) => [s.at, s.url.split("/").at(-1)]), [[1, "dog.webp"]]);
  });
});
