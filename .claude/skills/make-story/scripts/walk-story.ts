// Walks every path of a story.json through the app's own engine: choices are taken by number, as a brain would.
import fs from "node:fs";
import path from "node:path";
import { normalizeStory, createInitialStoryState, applyStoryUpdate, openBranches, openAnytimeEndings, buildStorySystemPrompt, buildStoryTurnContext } from "../../../../src/story.ts";

const file = process.argv[2];
const raw = JSON.parse(fs.readFileSync(file, "utf8"));
const m = normalizeStory(raw, raw.id);
if (!m) throw new Error("not a story");
const problems: string[] = [];
const beatIds = new Set(m.beats.map((b) => b.id));
const charIds = new Set(m.characters.map((c) => c.id));
if (raw.beats.length !== m.beats.length) problems.push(`normalize dropped beats: ${raw.beats.length} -> ${m.beats.length}`);
for (const b of m.beats) {
  if (!m.locations[b.locationId]) problems.push(`${b.id}: unknown location ${b.locationId}`);
  for (const c of b.cast) if (!charIds.has(c.id)) problems.push(`${b.id}: unknown cast ${c.id}`);
  const rawBeat = raw.beats.find((x: any) => x.id === b.id);
  if (rawBeat.branches.length !== b.branches.length) problems.push(`${b.id}: normalize dropped branches`);
  for (const br of b.branches) {
    if (!beatIds.has(br.nextBeat)) problems.push(`${b.id}: missing target ${br.nextBeat}`);
    for (const k of Object.keys(br.affection ?? {})) if (!charIds.has(k)) problems.push(`${b.id}: unknown affection key ${k}`);
  }
  if (!b.ending && !b.branches.length) problems.push(`${b.id}: no branches and no ending`);
}
if (raw.anytimeEndings.length !== m.anytimeEndings.length) problems.push("normalize dropped an anytime ending");

// Every path, taking each open choice in turn (the brain's own affection left out: only what the story itself gives).
const reached = new Set<string>();
const endings = new Map<string, string[]>();
let paths = 0;
const seen = new Set<string>();
function walk(state: ReturnType<typeof createInitialStoryState>, trail: string[]) {
  reached.add(state.beatId);
  const beat = m!.beats.find((b) => b.id === state.beatId)!;
  if (beat.ending) {
    paths++;
    const key = beat.ending.id;
    if (!endings.has(key)) endings.set(key, trail);
    return;
  }
  const open = openBranches(beat, state);
  if (!open.length) problems.push(`stuck at ${beat.id} with ${JSON.stringify({ flags: state.flags, aff: state.affection })}`);
  open.forEach((br, i) => {
    const next = applyStoryUpdate(m!, state, { choice: i + 1, beat: br.nextBeat, affection: {}, flags: [], improv: false, diverge: false });
    if (next.beatId !== br.nextBeat) problems.push(`${beat.id}: choice ${i + 1} did not move to ${br.nextBeat}`);
    // A state already walked plays the same from here on; without this a long story takes hours.
    const key = `${next.beatId}|${JSON.stringify(next.affection)}|${[...next.flags].sort()}`;
    if (seen.has(key)) return;
    seen.add(key);
    walk(next, [...trail, `${beat.id}#${i + 1}`]);
  });
}
const start = createInitialStoryState(m, "Someone");
walk(start, []);
for (const b of m.beats) if (!reached.has(b.id) && !m.anytimeEndings.some((e) => e.beat === b.id)) problems.push(`unreachable beat ${b.id}`);
console.log(`beats ${m.beats.length}, distinct endings states ${paths}, endings reached: ${[...endings.keys()].join(", ")}`);
for (const [k, t] of endings) console.log(`  ${k}: ${t.join(" > ")}`);
const sys = buildStorySystemPrompt(m, start);
console.log(`system prompt ${sys.length} chars; protagonist ${start.protagonistName}; when ${start.when}`);
console.log(`anytime endings open at start: ${openAnytimeEndings(m, m.beats[0], start).map((e) => e.beat).join(", ")}`);
if (process.argv[3] === "--show") console.log(sys + "\n\n" + buildStoryTurnContext(m, start, true));
console.log(problems.length ? `PROBLEMS:\n${problems.join("\n")}` : "no problems");
