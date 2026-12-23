// Walks every path the way the demo plays it (shared rules, choice effects, scripts) and checks labels and variants.
// A story with `carryOver` is walked from a fresh start and from every end state of the earlier story that carries over: that
// story is the second argument, or the folder named by `from` next to this story's folder.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { openBranches, beatScript, conditionHolds, carryOverOf, carriedStart } from "../../../../public/story-rules.js";
const story = JSON.parse(readFileSync(process.argv[2], "utf8"));
const beats = Object.fromEntries(story.beats.map((b) => [b.id, b]));
const carry = carryOverOf(story);
function looksAt(v, out = { flags: new Set(), chars: new Set() }) { // what the conditions in here look at
  if (Array.isArray(v)) { v.forEach((x) => looksAt(x, out)); return out; }
  if (!v || typeof v !== "object") return out;
  for (const [k, x] of Object.entries(v)) {
    if (k === "requires" && x && typeof x === "object") {
      for (const f of [...(x.flags || []), ...(x.notFlags || []), ...(x.anyFlags || [])]) out.flags.add(f);
      for (const c of [...Object.keys(x.minAffection || {}), ...Object.keys(x.maxAffection || {})]) out.chars.add(c);
    }
    looksAt(x, out);
  }
  return out;
}
const looked = looksAt(story.beats);
// What a beat or anything after it still looks at: states that differ only in the rest play the same from there.
const ahead = Object.fromEntries(story.beats.map((b) => [b.id, looksAt(b)]));
for (let grew = true; grew; ) {
  grew = false;
  for (const b of story.beats) for (const br of b.branches || []) for (const kind of ["flags", "chars"]) for (const x of ahead[br.nextBeat]?.[kind] || [])
    if (!ahead[b.id][kind].has(x)) { ahead[b.id][kind].add(x); grew = true; }
}
const starts = carry ? carriedStarts() : [{ affection: {}, flags: [] }];
const setFlags = new Set([...story.beats.flatMap((b) => b.branches.flatMap((br) => br.setFlags || [])), ...starts.flatMap((s) => s.flags)]);
const problems = new Set(); const endings = new Map(); const seen = new Set(); const usedVariants = new Set(); const usedAlso = new Set();
for (const b of story.beats) for (const [kind, items] of [["variant", b.script?.variants], ["also", b.script?.also]])
  for (const [i, v] of (items || []).entries())
    for (const f of [...(v.requires?.flags || []), ...(v.requires?.anyFlags || [])]) if (!setFlags.has(f)) problems.add(`${b.id} ${kind} ${i}: flag ${f} is never set`);
let paths = 0;
function walk(id, st, trail) {
  const b = beats[id];
  const sc = beatScript(b, st);
  if (!sc) problems.add(`${id}: no script`);
  const own = beatScript({ script: { ...b.script, also: [] } }, st); // the scene without its added lines, to tell which text was shown
  const vi = (b.script?.variants || []).findIndex((v) => v.text === own?.text); if (vi >= 0) usedVariants.add(`${id}#${vi}`); else usedVariants.add(`${id}#base`);
  for (const [i, a] of (b.script?.also || []).entries()) if (conditionHolds(a.requires, st)) usedAlso.add(`${id}#${i}`);
  const open = openBranches(b, st);
  if (b.ending) { paths++; endings.set(b.ending.id, (endings.get(b.ending.id) || 0) + 1); return; }
  if (!open.length) { problems.add(`${id}: stuck with ${JSON.stringify(st)}`); return; }
  const labels = open.map((br) => br.label);
  if (new Set(labels).size !== labels.length) problems.add(`${id}: two open choices share a label ${JSON.stringify(st)}`);
  if (labels.some((l) => !l)) problems.add(`${id}: unlabelled choice`);
  for (const br of open) if (/\[(picture|scene)\b/.test(br.reply || "")) problems.add(`${id}: a choice's reply cannot hold [picture] or [scene] (${br.label})`);
  for (const br of open) {
    const aff = { ...st.affection }; for (const [k, v] of Object.entries(br.affection || {})) aff[k] = (aff[k] ?? 0) + v;
    const flags = [...new Set([...st.flags, ...(br.setFlags || [])])];
    // Two states that differ only in flags and numbers nothing ahead looks at play the same from here on.
    const key = `${br.nextBeat}|${JSON.stringify(Object.entries(aff).filter(([k]) => ahead[br.nextBeat].chars.has(k)).sort())}|${flags.filter((f) => ahead[br.nextBeat].flags.has(f)).sort()}`;
    if (seen.has(key)) { paths++; continue; } seen.add(key);
    walk(br.nextBeat, { affection: aff, flags }, [...trail, id]);
  }
}
for (const st of starts) walk(story.startBeat, st, []);
for (const b of story.beats) { const n = (b.script?.variants || []).length; for (let i = 0; i < n; i++) if (!usedVariants.has(`${b.id}#${i}`)) problems.add(`${b.id} variant ${i} never shown`); if (!usedVariants.has(`${b.id}#base`) && !b.ending?.id?.startsWith("bad")) problems.add(`${b.id}: base text never shown`); }
for (const b of story.beats) for (const i of (b.script?.also || []).keys()) if (!usedAlso.has(`${b.id}#${i}`)) problems.add(`${b.id} also ${i} never shown`);
if (carry) console.log(`starts: ${starts.length} (fresh, and the distinct end states of ${carry.from} that carry over, by the flags tested here)`);
console.log("endings via choices:", Object.fromEntries(endings));
console.log(problems.size ? [...problems].join("\n") : "no problems");

/** The fresh start, and one start per distinct end state of the earlier story at an ending that carries over. */
function carriedStarts() {
  const ids = story.characters.map((c) => c.id);
  const fresh = carriedStart(carry, ids, null, carry.title);
  const out = [{ affection: fresh.affection, flags: [...fresh.flags].sort() }];
  const file = process.argv[3] || path.join(path.dirname(path.resolve(process.argv[2])), "..", carry.from, "story.json");
  if (!existsSync(file)) { console.log(`(${carry.from} not found at ${file}: walking the fresh start only)`); return out; }
  const earlier = JSON.parse(readFileSync(file, "utf8"));
  const eb = Object.fromEntries(earlier.beats.map((b) => [b.id, b]));
  const done = new Set(); const ends = new Map();
  (function go(id, st) {
    const b = eb[id];
    if (b.ending) { const save = { storyId: carry.from, ending: b.ending, flags: st.flags, affection: st.affection };
      if (!carry.endings.length || carry.endings.includes(b.ending.id)) ends.set(JSON.stringify([b.ending.id, [...st.flags].sort(), st.affection]), save); return; }
    for (const br of openBranches(b, st)) {
      const affection = { ...st.affection }; for (const [k, v] of Object.entries(br.affection || {})) affection[k] = (affection[k] ?? 0) + v;
      const flags = [...new Set([...st.flags, ...(br.setFlags || [])])].sort();
      const key = `${br.nextBeat}|${JSON.stringify(affection)}|${flags}`; if (done.has(key)) continue; done.add(key);
      go(br.nextBeat, { affection, flags });
    }
  })(earlier.startBeat, { affection: {}, flags: [] });
  // Only what this story tests makes a different start: the earlier flags it names, and the numbers of the characters a condition
  // looks at. The rest is dropped, so the walk stays small.
  const tested = looked.flags; const counted = looked.chars;
  const keys = new Set([JSON.stringify(out[0])]);
  for (const save of ends.values()) {
    const s = carriedStart(carry, ids, save, carry.title); const st = { affection: Object.fromEntries(Object.entries(s.affection).filter(([k]) => counted.has(k))), flags: s.flags.filter((f) => tested.has(f)).sort() };
    const k = JSON.stringify(st); if (!keys.has(k)) { keys.add(k); out.push(st); }
  }
  return out;
}
