// Walks every path the way the demo plays it (shared rules, choice effects, scripts) and checks labels and variants.
import { readFileSync } from "node:fs";
import { openBranches, beatScript } from "../../../../public/story-rules.js";
const story = JSON.parse(readFileSync(process.argv[2], "utf8"));
const beats = Object.fromEntries(story.beats.map((b) => [b.id, b]));
const setFlags = new Set(story.beats.flatMap((b) => b.branches.flatMap((br) => br.setFlags || [])));
const problems = new Set(); const endings = new Map(); const seen = new Set(); const usedVariants = new Set();
for (const b of story.beats) for (const [i, v] of (b.script?.variants || []).entries())
  for (const f of [...(v.requires?.flags || []), ...(v.requires?.anyFlags || [])]) if (!setFlags.has(f)) problems.add(`${b.id} variant ${i}: flag ${f} is never set`);
let paths = 0;
function walk(id, st, trail) {
  const b = beats[id];
  const sc = beatScript(b, st);
  if (!sc) problems.add(`${id}: no script`);
  const vi = (b.script?.variants || []).findIndex((v) => v.text === sc?.text); if (vi >= 0) usedVariants.add(`${id}#${vi}`); else usedVariants.add(`${id}#base`);
  const open = openBranches(b, st);
  if (b.ending) { paths++; endings.set(b.ending.id, (endings.get(b.ending.id) || 0) + 1); return; }
  if (!open.length) { problems.add(`${id}: stuck with ${JSON.stringify(st)}`); return; }
  const labels = open.map((br) => br.label);
  if (new Set(labels).size !== labels.length) problems.add(`${id}: two open choices share a label ${JSON.stringify(st)}`);
  if (labels.some((l) => !l)) problems.add(`${id}: unlabelled choice`);
  for (const br of open) {
    const aff = { ...st.affection }; for (const [k, v] of Object.entries(br.affection || {})) aff[k] = (aff[k] ?? 0) + v;
    const flags = [...new Set([...st.flags, ...(br.setFlags || [])])];
    const key = `${br.nextBeat}|${JSON.stringify(aff)}|${flags.sort()}`;
    if (seen.has(key)) { paths++; continue; } seen.add(key);
    walk(br.nextBeat, { affection: aff, flags }, [...trail, id]);
  }
}
walk(story.startBeat, { affection: {}, flags: [] }, []);
for (const b of story.beats) { const n = (b.script?.variants || []).length; for (let i = 0; i < n; i++) if (!usedVariants.has(`${b.id}#${i}`)) problems.add(`${b.id} variant ${i} never shown`); if (!usedVariants.has(`${b.id}#base`) && !b.ending?.id?.startsWith("bad")) problems.add(`${b.id}: base text never shown`); }
console.log("endings via choices:", Object.fromEntries(endings));
console.log(problems.size ? [...problems].join("\n") : "no problems");
