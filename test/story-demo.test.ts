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
        cast: [{ id: "dra", slot: "center" }],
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
  const assets = { backgrounds: {}, endings: {}, protagonist: null, protagonists: { trial: "stories/trial/protagonist.webp" }, sprites: { trial: { dra: { neutral: "s/dra/neutral.webp", happy: "s/dra/happy.webp", "happy-blink": "s/dra/happy-blink.webp" } } } };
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
    assert.equal(s.cast[0].imageUrl, "s/dra/happy.webp");
    assert.equal(s.cast[0].blinkUrl, "s/dra/happy-blink.webp");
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
