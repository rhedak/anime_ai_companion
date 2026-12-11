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

/**
 * Whether the player has not answered in the current scene yet: no line of theirs since the story entered it.
 * @param {Array<{ role: string; beatId: string }>} turns
 * @param {string} beatId
 */
export function justArrived(turns, beatId) {
  for (let i = turns.length - 1; i >= 0 && turns[i].beatId === beatId; i--) if (turns[i].role === "player") return false;
  return true;
}
