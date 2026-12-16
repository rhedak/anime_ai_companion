/**
 * Story mode rules shared by the server (`src/story.ts`) and the browser demo (`demo/story-demo.js`), so both open the same choices.
 * Plain JavaScript with no imports: the demo copies it as it is.
 */

/** @param {unknown} v */
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
/** @param {unknown} v @returns {Record<string, number>} */
const nums = (v) => (v && typeof v === "object" && !Array.isArray(v) ? /** @type {Record<string, number>} */ (v) : {});

/**
 * Whether a condition holds now: every flag in `flags`, none in `notFlags`, at least one of `anyFlags`, and each character's affection at
 * least `minAffection` (and at most `maxAffection`). No condition always holds.
 * @param {any} cond
 * @param {{ flags: string[]; affection: Record<string, number> }} state
 */
export function conditionHolds(cond, state) {
  if (!cond || typeof cond !== "object") return true;
  const has = (/** @type {string} */ f) => state.flags.includes(f);
  if (!list(cond.flags).every(has)) return false;
  if (list(cond.notFlags).some(has)) return false;
  const any = list(cond.anyFlags);
  if (any.length && !any.some(has)) return false;
  for (const [id, min] of Object.entries(nums(cond.minAffection))) if (typeof min === "number" && (state.affection[id] ?? 0) < min) return false;
  for (const [id, max] of Object.entries(nums(cond.maxAffection))) if (typeof max === "number" && (state.affection[id] ?? 0) > max) return false;
  return true;
}

/**
 * The choices of a beat that are open now, in the order the story lists them.
 * @template {{ requires?: any }} B
 * @param {{ branches: B[] }} beat
 * @param {{ flags: string[]; affection: Record<string, number> }} state
 * @returns {B[]}
 */
export function openBranches(beat, state) {
  return (beat.branches || []).filter((br) => conditionHolds(br.requires, state));
}

/**
 * What the page shows for a beat's time: its own label, or "Day N".
 * @param {{ when?: string; day?: number }} item
 */
export function whenLabel(item) {
  return item?.when || `Day ${item?.day ?? 1}`;
}

/**
 * The written-out scene of a beat for playing without a brain: the first variant whose condition holds, else the beat's own `script`,
 * with every line of `also` whose condition holds added after it (before it with `before`), each in the order the story lists them.
 * @param {{ script?: any }} beat
 * @param {{ flags: string[]; affection: Record<string, number> }} state
 * @returns {{ speaker?: string; emotion?: string; text: string } | null}
 */
export function beatScript(beat, state) {
  const script = beat?.script;
  if (!script || typeof script !== "object") return null;
  const variant = Array.isArray(script.variants) ? script.variants.find((v) => v && typeof v.text === "string" && conditionHolds(v.requires, state)) : null;
  const text = variant?.text ?? script.text;
  if (typeof text !== "string" || !text.trim()) return null;
  const also = Array.isArray(script.also) ? script.also.filter((a) => a && typeof a.text === "string" && a.text.trim() && conditionHolds(a.requires, state)) : [];
  return {
    speaker: typeof (variant?.speaker ?? script.speaker) === "string" ? variant?.speaker ?? script.speaker : undefined,
    emotion: typeof (variant?.emotion ?? script.emotion) === "string" ? variant?.emotion ?? script.emotion : undefined,
    text: [...also.filter((a) => a.before).map((a) => a.text), text, ...also.filter((a) => !a.before).map((a) => a.text)].join("\n\n"),
  };
}

/**
 * The name of a beat's own picture (`scenes/<name>`): the first of `art.variants` whose condition holds, else `art.id`. An empty name
 * means no picture on that route, for one that would show someone who is not there.
 * @param {{ art?: any }} beat
 * @param {{ flags: string[]; affection: Record<string, number> }} state
 * @returns {string | null}
 */
export function beatArt(beat, state) {
  // A plain name is the short form. The app's server normalises it; the demo reads a downloaded story.json as it is written.
  const art = typeof beat?.art === "string" ? { id: beat.art } : beat?.art;
  if (!art || typeof art !== "object") return null;
  const variant = Array.isArray(art.variants) ? art.variants.find((v) => v && conditionHolds(v.requires, state)) : null;
  const id = variant ? variant.id : art.id;
  return typeof id === "string" && id ? id : null;
}

/**
 * The paragraphs of a story text, as the page shows them and steps through them: every line with something on it.
 * @param {string} text
 */
export function paragraphs(text) {
  return String(text || "").split("\n").filter((line) => line.trim());
}

/**
 * Takes the `[picture name]` marks off a written-out scene. A mark at the start of a paragraph gives that paragraph its picture.
 * @param {string} text
 * @returns {{ text: string; marks: Array<{ at: number; id: string }> }}
 */
export function takePictures(text) {
  const marks = [];
  const lines = [];
  for (const line of paragraphs(text)) {
    const mark = /^\s*\[picture ([a-z0-9][a-z0-9_-]{0,47})\]\s*/i.exec(line);
    const rest = mark ? line.slice(mark[0].length) : line;
    if (!rest.trim()) continue;
    if (mark) marks.push({ at: lines.length, id: mark[1].toLowerCase() });
    lines.push(rest);
  }
  return { text: lines.join("\n\n"), marks };
}

const ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
/** @param {unknown} v @returns {string[]} */
const ids = (v) => [...new Set(list(v).map((x) => x.trim().toLowerCase()).filter((x) => ID.test(x)))];
/** @param {unknown} v @param {number} max */
const line = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * A story's `carryOver`: it continues another story (`from`), and a new game starts either fresh or from a save of that story that reached
 * one of its `endings` (all of them when none are listed). The flags of that save (only those in `flags`, when listed) come over with
 * `prefix` in front, and so does the ending's id; each character's value comes over for the characters in `affection` (all of this story's,
 * when none are listed), no higher than `cap` when that is given. `fresh` is the start without a save: an ending of the earlier story to assume, its flags and values. `recap` lines
 * whose condition holds at the start tell a brain what happened before. Checked here because the demo reads a story.json as it is written.
 * @param {any} manifest
 * @returns {null | { from: string; title: string; prefix: string; endings: string[]; flags: string[] | null; affection: string[] | null; cap: number | null;
 *   fresh: { label: string; ending: string; endingTitle: string; flags: string[]; affection: Record<string, number> }; recap: Array<{ requires?: any; text: string }> }}
 */
export function carryOverOf(manifest) {
  const c = manifest?.carryOver;
  if (!c || typeof c !== "object" || typeof c.from !== "string" || !ID.test(c.from) || c.from === manifest.id) return null;
  const fresh = c.fresh && typeof c.fresh === "object" ? c.fresh : {};
  /** @type {Record<string, number>} */
  const freshValues = {};
  for (const [k, n] of Object.entries(nums(fresh.affection))) if (ID.test(k) && Number.isFinite(n)) freshValues[k] = Math.max(-1000, Math.min(1000, Math.round(n)));
  const prefix = typeof c.prefix === "string" && /^[a-z0-9_-]{0,12}$/.test(c.prefix) ? c.prefix : "";
  return {
    from: c.from,
    title: line(c.title, 80),
    prefix,
    endings: ids(c.endings),
    flags: Array.isArray(c.flags) ? ids(c.flags) : null,
    affection: Array.isArray(c.affection) ? ids(c.affection) : null,
    cap: Number.isFinite(c.cap) ? Math.max(0, Math.min(1000, Math.round(c.cap))) : null,
    fresh: {
      label: line(fresh.label, 80) || "Start fresh",
      ending: typeof fresh.ending === "string" && ID.test(fresh.ending) ? fresh.ending : "",
      endingTitle: line(fresh.endingTitle, 80),
      flags: ids(fresh.flags),
      affection: freshValues,
    },
    recap: (Array.isArray(c.recap) ? c.recap : [])
      .filter((r) => r && typeof r === "object" && line(r.text, 400))
      .map((r) => ({ requires: r.requires, text: line(r.text, 400) }))
      .slice(0, 60),
  };
}

/**
 * Whether a save of the earlier story can start this one: it reached an ending, one of the listed ones if the story lists them.
 * @param {NonNullable<ReturnType<typeof carryOverOf>>} carry
 * @param {any} saved
 */
export function canCarry(carry, saved) {
  const ending = saved?.ending?.id;
  if (!saved || saved.storyId !== carry.from || typeof ending !== "string") return false;
  return !carry.endings.length || carry.endings.includes(ending);
}

/**
 * The numbers of a finished save as they come over: none above `cap`.
 * @param {{ cap: number | null }} carry
 * @param {unknown} values
 * @returns {Record<string, number>}
 */
export function carriedValues(carry, values) {
  return Object.fromEntries(Object.entries(nums(values)).map(([id, n]) => [id, carry.cap === null || typeof n !== "number" ? n : Math.min(n, carry.cap)]));
}

/**
 * What a new game of a continuing story starts with: the flags and values of a finished save of the earlier story (fresh when `saved` is
 * null), and a note of where it came from, with the recap lines that hold.
 * @param {NonNullable<ReturnType<typeof carryOverOf>>} carry
 * @param {string[]} characterIds this story's characters
 * @param {any} saved a save that `canCarry`, or null
 * @param {string} fromTitle what the earlier story is called
 */
export function carriedStart(carry, characterIds, saved, fromTitle) {
  const ending = saved ? { id: String(saved.ending.id), title: line(saved.ending.title, 80) || String(saved.ending.id) } : carry.fresh.ending ? { id: carry.fresh.ending, title: carry.fresh.endingTitle || carry.fresh.ending } : null;
  const earlier = saved ? list(saved.flags).filter((f) => ID.test(f) && (!carry.flags || carry.flags.includes(f))) : carry.fresh.flags;
  const flags = [...new Set([...earlier, ...(ending ? [ending.id] : [])].map((f) => `${carry.prefix}${f}`).filter((f) => ID.test(f)))];
  /** @type {Record<string, number>} */
  const affection = {};
  const values = saved ? carriedValues(carry, saved.affection) : carry.fresh.affection;
  for (const id of characterIds) {
    const n = values[id];
    affection[id] = (!carry.affection || carry.affection.includes(id)) && typeof n === "number" && Number.isFinite(n) ? n : 0;
  }
  const recap = carry.recap.filter((r) => conditionHolds(r.requires, { flags, affection })).map((r) => r.text);
  return { flags, affection, carried: { from: carry.from, fromTitle, fresh: !saved, ending, recap } };
}

/**
 * Whether the player has not answered in the current scene yet: no line of theirs since the story entered it.
 * @param {Array<{ role: string; beatId: string }>} turns
 * @param {string} beatId
 */
export function justArrived(turns, beatId) {
  for (let i = turns.length - 1; i >= 0 && turns[i].beatId === beatId; i--) if (turns[i].role === "player") return false;
  return true;
}
