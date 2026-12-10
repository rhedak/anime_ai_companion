import assert from "node:assert/strict";
import { describe, it } from "node:test";
// @ts-expect-error: plain JavaScript with no types of its own
import { createDemoStory } from "../demo/story-demo.js";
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
        script: { text: "Plain text.", variants: [{ requires: { flags: ["kind"] }, text: "Kind text." }] },
        branches: [
          { intent: "Together", label: "Go together.", nextBeat: "end", requires: { minAffection: { dra: 2 } } },
          { intent: "Alone", label: "Go alone.", nextBeat: "end", requires: { maxAffection: { dra: 1 } } },
        ],
      },
      { id: "end", day: 2, locationId: "hall", cast: [], summary: "End.", ending: { id: "end", title: "The End" }, branches: [] },
    ],
  };
  const s = normalizeStory(raw, "trial");
  assert.ok(s);
  return s;
}

function harness() {
  const sent: any[] = [];
  const assets = { backgrounds: {}, endings: {}, protagonist: null, protagonists: { trial: "stories/trial/protagonist.webp" }, sprites: { trial: { dra: { neutral: "s/dra/neutral.webp", happy: "s/dra/happy.webp", "happy-blink": "s/dra/happy-blink.webp" }, "dra-robes": { neutral: "s/dra-robes/neutral.webp" } } } };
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
    assert.equal(s.turns.at(-1).text, "Kind text.");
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
