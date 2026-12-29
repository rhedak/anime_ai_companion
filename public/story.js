/**
 * Visual-novel Story mode controller (`public/story.js`).
 * Pure DOM text rendering (no HTML injection from model output).
 */

import { closeOpenMarks } from "./narration.js";
import { paragraphs } from "./story-rules.js";
import { RATES } from "./speech.js";

/** @param {string} id */
const el = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * "Day N", or the story's own label for that time (a date, a term). Saves and the demo from before the label existed have only `day`.
 * @param {{ when?: string; day?: number }} item
 */
const whenOf = (item) => item?.when || `Day ${item?.day ?? 1}`;

/**
 * Renders VN text safely: `**bold**` becomes `<strong>`, `*narration*` becomes italic `<em>`; everything else is plain text.
 * @param {HTMLElement} container
 * @param {string} raw
 */
function renderVnText(container, raw) {
  container.replaceChildren();
  const lines = String(raw || "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // A new scene's heading, which may still be typing out.
    if (line.startsWith("[") && "[scene ".startsWith(line.slice(0, 7))) {
      const heading = document.createElement("div");
      heading.className = "story-scene-divider story-scene-inline";
      heading.textContent = line.slice(7).replace(/\]$/, "");
      container.appendChild(heading);
      continue;
    }
    const p = document.createElement("p");
    const parts = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        const strong = document.createElement("strong");
        strong.textContent = part.slice(2, -2);
        p.appendChild(strong);
      } else if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
        const em = document.createElement("em");
        em.textContent = part.slice(1, -1);
        p.appendChild(em);
      } else {
        p.appendChild(document.createTextNode(part));
      }
    }
    if (p.childNodes.length) container.appendChild(p);
  }
}

/**
 * @param {{
 *   send: (msg: Record<string, unknown>) => void;
 *   onExit: (target: "chat" | "work") => void;
 *   voice?: () => ReturnType<typeof import("./speech.js").createVoice>;
 *   page?: (title: string | null) => void;
 *   brain?: () => { value: string; options: { value: string; label: string }[] };
 *   setBrain?: (value: string) => void;
 * }} hooks
 */
export function createStoryUI(hooks) {
  let active = false;
  let inPicker = true;
  /** @type {any[]} */
  let catalog = [];
  /** @type {any | null} */
  let state = null;
  /** The player bar at the bottom folded away (remembered), and the text hidden to see the picture (not remembered). */
  let footerFolded = false;
  try {
    footerFolded = localStorage.getItem("storyFooterFolded") === "1";
  } catch {}
  let textHidden = false;
  let streamingText = "";

  const shell = el("story-shell");
  const picker = el("story-picker");
  const pickerList = el("story-picker-list");
  const remoteEl = el("story-remote");
  /** Stories to download: nothing is fetched until the player opens the list, and nothing downloaded before their yes. */
  const remote = { open: false, loading: false, error: "", stories: /** @type {any[]} */ ([]), asking: "", progress: /** @type {Record<string, { text: string, error?: boolean }>} */ ({}) };
  const stage = el("story-stage");
  const bgEl = el("story-bg");
  const cgWrap = el("story-cg");
  const spritesEl = el("story-sprites");
  const hudEl = el("story-hud");
  const textEl = el("story-text");
  const errorEl = el("story-error");
  const creditsEl = el("story-credits");
  const creditsBg = /** @type {HTMLImageElement} */ (el("story-credits-bg"));
  const creditsTrack = el("story-credits-track");
  const protagWrap = el("story-protagonist");
  const protagImg = /** @type {HTMLImageElement} */ (el("story-protagonist-img"));
  const protagPlaceholder = el("story-protagonist-placeholder");
  const protagLabel = el("story-protagonist-name");
  const form = /** @type {HTMLFormElement} */ (el("story-form"));
  const input = /** @type {HTMLInputElement} */ (el("story-input"));
  const sendBtn = /** @type {HTMLButtonElement} */ (el("story-send"));
  const stopBtn = /** @type {HTMLButtonElement} */ (el("story-stop"));
  const choicesEl = el("story-choices");
  const nextBtn = el("story-next");
  const demoNoteEl = el("story-demo-note");
  const slotsDrawer = el("story-slots-drawer");
  const slotsList = el("story-slots-list");
  const statusDrawer = el("story-status-drawer");
  const optionsDrawer = el("story-options-drawer");
  const autoBtn = el("story-auto");
  const statusBody = el("story-status-body");
  const endingBanner = el("story-ending-banner");
  const endingTitle = el("story-ending-title");
  const handoffBanner = el("story-work-handoff");
  const loadingEl = el("story-loading");
  const loadingLabel = el("story-loading-label");

  /** Timers for sprite idle blinking, idle expression shifts, talking mouth frames, and typewriter reveal. */
  /** @type {number[]} */
  let animTimers = [];
  /** @type {number | null} */
  let typeTimer = null;
  let isTyping = false;
  let lastAnimatedTurnKey = "";
  /** @type {Array<{ img: HTMLImageElement; baseUrl: string; blinkUrl: string | null; talkUrls: string[]; altUrl: string | null; speaking: boolean }>} */
  let activeSprites = [];

  function stopAnimations() {
    for (const t of animTimers) clearTimeout(t);
    animTimers = [];
    activeSprites = [];
  }

  function stopTypewriter() {
    if (typeTimer !== null) {
      clearInterval(typeTimer);
      typeTimer = null;
    }
    isTyping = false;
  }

  function startSpriteAnimations() {
    for (const sp of activeSprites) {
      // Preload alternate frames so swaps are instant with zero flicker.
      for (const u of [sp.blinkUrl, sp.altUrl, ...sp.talkUrls]) {
        if (!u) continue;
        const pre = new Image();
        pre.src = u;
      }

      // Natural blinking loop
      if (sp.blinkUrl) {
        const scheduleBlink = () => {
          const delay = 2600 + Math.random() * 3200;
          const t1 = window.setTimeout(() => {
            if (!active || inPicker) return;
            if (!isTyping || !sp.speaking) {
              const prev = sp.img.getAttribute("src") || sp.baseUrl;
              sp.img.src = sp.blinkUrl;
              const t2 = window.setTimeout(() => {
                if (active && !inPicker && (!isTyping || !sp.speaking)) sp.img.src = prev;
                scheduleBlink();
              }, 130);
              animTimers.push(t2);
            } else {
              scheduleBlink();
            }
          }, delay);
          animTimers.push(t1);
        };
        scheduleBlink();
      }

      // Occasional subtle idle glance (regular <-> thinking)
      if (sp.altUrl) {
        const scheduleGlance = () => {
          const delay = 6500 + Math.random() * 6500;
          const t1 = window.setTimeout(() => {
            if (!active || inPicker) return;
            if (!isTyping) {
              sp.img.src = sp.altUrl;
              const t2 = window.setTimeout(() => {
                if (active && !inPicker && !isTyping) sp.img.src = sp.baseUrl;
                scheduleGlance();
              }, 1900 + Math.random() * 1000);
              animTimers.push(t2);
            } else {
              scheduleGlance();
            }
          }, delay);
          animTimers.push(t1);
        };
        scheduleGlance();
      }

      // Talking mouth frames while typewriter is revealing the active speaker's text
      if (sp.speaking && sp.talkUrls.length) {
        let talkIdx = 0;
        const tickTalk = () => {
          const t = window.setTimeout(() => {
            if (!active || inPicker) return;
            if (isTyping || speaking || (state?.busy && streamingText)) {
              const pool = [sp.baseUrl, ...sp.talkUrls];
              talkIdx = (talkIdx + 1) % pool.length;
              sp.img.src = pool[talkIdx];
            } else if (sp.talkUrls.includes(sp.img.getAttribute("src") || "")) {
              sp.img.src = sp.baseUrl;
            }
            tickTalk();
          }, 135);
          animTimers.push(t);
        };
        tickTalk();
      }
    }
  }

  function openCredits() {
    if (!state?.ending) return;
    creditsBg.src = state.endingImageUrl || state.bgUrl || "";
    creditsBg.hidden = !(state.endingImageUrl || state.bgUrl);
    creditsTrack.replaceChildren();
    const blocks = [
      { h2: state.ending.title },
      { h4: "Scenario", p: state.title },
      { h4: "Starring", p: [state.protagonistName, ...(state.castNames || [])].join("  ·  ") },
      ...(state.settingLine ? [{ h4: "Setting", p: state.settingLine }] : []),
      { h4: "Powered by", p: "Anime AI Companion" },
      { p: "Thank you for playing." },
    ];
    for (const b of blocks) {
      const box = document.createElement("div");
      if (b.h2) {
        const h2 = document.createElement("h2");
        h2.textContent = b.h2;
        box.appendChild(h2);
      }
      if (b.h4) {
        const h4 = document.createElement("h4");
        h4.textContent = b.h4;
        box.appendChild(h4);
      }
      if (b.p) {
        const p = document.createElement("p");
        p.textContent = b.p;
        box.appendChild(p);
      }
      creditsTrack.appendChild(box);
    }
    // Restart CSS scroll animation cleanly each time credits open
    creditsTrack.style.animation = "none";
    void creditsTrack.offsetHeight;
    creditsTrack.style.animation = "";
    creditsEl.hidden = false;
  }

  function closeDrawers() {
    slotsDrawer.hidden = true;
    statusDrawer.hidden = true;
    optionsDrawer.hidden = true;
    creditsEl.hidden = true;
  }

  /** Shows the "writing scene" overlay only while the scene request has no text yet. */
  function syncLoading() {
    const waiting = Boolean(state?.busy) && !streamingText;
    loadingEl.hidden = !waiting;
    if (!waiting) return;
    const who = state?.speakerName;
    loadingLabel.textContent = who && who !== "Narrator" ? `${who} is writing…` : "Writing scene…";
  }

  /**
   * A passage longer than the text area is read a screen at a time: it starts at its first line and waits for Next (or a tap).
   * `start` is the turn it begins at, `pageTop` where the shown page begins in the text, `done` once its end has been shown.
   * With Auto on, `wait` is the seconds left before the text moves (null: not set yet) and `ending` says the end has had its time.
   * The newest scene comes a paragraph at a time: `parts` are its paragraphs and `step` the last one shown, `paced` the
   * characters of that one that were typed at the reading speed.
   * @type {{ storyId: string; key: string; count: number; start: number; live: boolean; done: boolean; pageTop: number | null; nextTop: number | null; wait: number | null; ending: boolean; step: number; parts: string[]; paced: number; from: { turn: number; part: number } | null } | null}
   */
  let reader = null;
  /** @type {HTMLElement | null} */
  let readerStartEl = null;
  /** @type {{ body: HTMLElement; text: string; from: number } | null} */
  let toType = null;
  /** How many characters of the newest scene the typing has reached. */
  let typedTo = 0;
  /** Where the newest scene's paragraphs are written, while it is being stepped through. */
  let stepBody = /** @type {HTMLElement | null} */ (null);
  /** Room under the text, so a page can start at its first line while its paragraphs are still coming. */
  const spacer = document.createElement("div");
  spacer.className = "story-spacer";
  let readerWidth = 0;
  /** When Next last turned a page: the choices appear where it was, so a second tap right after must not pick one. */
  let pagedAt = 0;

  /** Auto types the text at a reading speed, in words a minute, and moves on a second later. Both are remembered. */
  let autoOn = false;
  let readingSpeed = 200;
  try {
    autoOn = localStorage.getItem("storyAuto") === "1";
    const saved = Number(localStorage.getItem("storyReadingSpeed"));
    if (saved >= 80 && saved <= 600) readingSpeed = saved;
  } catch {}
  let autoFrame = 0;
  let autoLast = 0;
  let autoPos = 0;
  /** A finger on the text holds it still. */
  let holding = false;
  /** How far down the text one word reaches, taken while the whole text is in place. */
  let wordHeight = 6;

  const pixelsPerSecond = () => (wordHeight * readingSpeed) / 60;

  /** Whether something is in the way of reading on: Auto waits, and so does its typing. */
  const autoPaused = () => voiceOn || holding || textHidden || !textEl.clientHeight || [slotsDrawer, statusDrawer, optionsDrawer].some((drawer) => !drawer.hidden);

  function autoStep(now) {
    autoFrame = 0;
    if (!autoOn || !active || inPicker || !reader || reader.done) return;
    // Capped, so a tab that comes back after a while does not leap ahead; a slow frame rate still keeps pace.
    const seconds = Math.min(1, Math.max(0, now - autoLast) / 1000);
    autoLast = now;
    const overflow = contentBottom() > textEl.scrollTop + textEl.clientHeight + 1;
    // A paragraph that fits is read while it is typed, so nothing is counted until it is all there.
    if (!autoPaused() && (overflow || !isTyping)) {
      const more = reader.step < reader.parts.length - 1;
      if (reader.wait === null) {
        // A paragraph longer than the screen is looked at, then scrolls: while it is being typed, as soon as it runs
        // past the bottom. One that fits gets the time to read what did not come at the reading speed.
        const part = reader.parts[reader.step] || "";
        const unread = part.split(/\s+/).length * Math.max(0, 1 - reader.paced / (part.length || 1));
        const left = (unread * 60) / readingSpeed;
        reader.wait = overflow ? (isTyping ? Infinity : 2) : reader.paced ? left : Math.max(1.5, left);
      }
      if (reader.wait === Infinity) {
        const typed = toType?.body.lastElementChild;
        if (!isTyping || (typed && typed.getBoundingClientRect().bottom > textEl.getBoundingClientRect().bottom)) reader.wait = 0;
      }
      if (Math.abs(textEl.scrollTop - autoPos) > 2) autoPos = textEl.scrollTop;
      if (reader.wait > 0) reader.wait -= seconds;
      else if (textEl.scrollTop + textEl.clientHeight < contentBottom() - 1) {
        autoPos += pixelsPerSecond() * seconds;
        textEl.scrollTop = autoPos;
        reader.pageTop = textEl.scrollTop + (parseFloat(getComputedStyle(textEl).paddingTop) || 0);
        reader.ending = false;
      } else if (more) {
        // The end of this paragraph: a second, then the next.
        if (!reader.ending) {
          reader.ending = true;
          reader.wait = 1;
        } else {
          nextPage();
          return; // laying out the new one has asked for the next frame
        }
      } else if (!reader.live) {
        // The bottom of the text has had no time yet: give it some before the choices push in.
        if (!reader.ending) {
          reader.ending = true;
          reader.wait = Math.max(2, (0.5 * textEl.clientHeight) / pixelsPerSecond());
        } else {
          reader.done = true;
          layoutReader();
          return;
        }
      }
    }
    autoFrame = requestAnimationFrame(autoStep);
  }

  function autoRun() {
    if (!autoOn || autoFrame || !reader || reader.done || nextBtn.hidden) return;
    autoPos = textEl.scrollTop;
    autoLast = performance.now();
    autoFrame = requestAnimationFrame(autoStep);
  }

  function showAuto() {
    autoBtn.setAttribute("aria-pressed", String(autoOn));
  }

  function toggleAuto() {
    autoOn = !autoOn;
    try {
      localStorage.setItem("storyAuto", autoOn ? "1" : "0");
    } catch {}
    showAuto();
    // Switched on by hand, it starts moving shortly. Switched off, the page is cut at whole lines again.
    if (reader) reader.wait = autoOn ? 1.5 : null;
    layoutReader();
  }

  /**
   * Read aloud: the newest scene, a sentence at a time, with the page following the voice. Off at every load,
   * because a browser only lets a page start speaking after a tap.
   */
  let voiceOn = false;
  let speaking = false;
  /** The passage being read and the sentence in it; `turnNo` drops what an earlier sentence reports late. */
  let spokenKey = "";
  let spokenAt = 0;
  let turnNo = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let guard;
  const voiceBtn = el("story-toggle-voice");

  const lastSceneBody = () => [...textEl.querySelectorAll(".story-entry.story:not(.streaming) .story-entry-body")].at(-1);

  /** The newest scene cut into sentences, each with its place on the page and who says it. */
  function sentences() {
    const body = lastSceneBody();
    const pitches = state?.speechPitch || {};
    const pitchOf = (label) => {
      const name = Object.keys(pitches).find((full) => full === label || full.split(" ").includes(label));
      return Math.min(1.5, Math.max(0.5, Number(name ? pitches[name] : 1) || 1));
    };
    /** @type {{ node: Node; from: number; to: number; text: string; pitch: number; part: number }[]} */
    const list = [];
    for (const [index, line] of [...(body?.children || [])].entries()) {
      let who = "";
      for (const part of line.childNodes) {
        if (part.nodeName === "STRONG") {
          who = (part.textContent || "").replace(/:\s*$/, "").trim();
          continue;
        }
        // Italics are the narrator, even in the middle of somebody's line.
        const node = part.nodeName === "EM" ? part.firstChild : part;
        const pitch = part.nodeName === "EM" || !who ? 1 : pitchOf(who);
        for (const match of (node?.textContent || "").matchAll(/[^.!?…]+[.!?…]*["'”’)\]]*/g)) {
          const text = match[0].trim();
          if (!/[\p{L}\p{N}]/u.test(text)) continue;
          const from = match.index + match[0].indexOf(text);
          list.push({ node: /** @type {Node} */ (node), from, to: from + text.length, text, pitch, part: index });
        }
      }
    }
    return list;
  }

  /** @param {{ node: Node; from: number; to: number }} sentence @returns its top and bottom down the feed */
  function placeOf(sentence) {
    const range = document.createRange();
    range.setStart(sentence.node, sentence.from);
    range.setEnd(sentence.node, sentence.to);
    const box = range.getBoundingClientRect();
    const base = textEl.getBoundingClientRect().top - textEl.scrollTop;
    return { top: box.top - base, bottom: box.bottom - base };
  }

  /** Turns the page when the voice has gone past the bottom of it. */
  function followVoice(sentence) {
    if (textHidden || !textEl.clientHeight || !reader || reader.done) return;
    const place = placeOf(sentence);
    const limit = reader.nextTop ?? textEl.scrollTop + textEl.clientHeight;
    if (place.bottom <= limit + 1 && place.bottom <= textEl.scrollTop + textEl.clientHeight + 1) return;
    reader.pageTop = place.top;
    layoutReader();
  }

  function hush() {
    turnNo++;
    clearTimeout(guard);
    if (speaking) hooks.voice?.().cancel();
    speaking = false;
  }

  function speakFrom(index) {
    clearTimeout(guard);
    if (!voiceOn || !active || inPicker) return;
    const sentence = sentences()[index];
    if (!sentence) {
      if (reader && !reader.done && reader.step < reader.parts.length - 1) {
        stepOn();
        layoutReader();
        return speakFrom(index);
      }
      speaking = false;
      if (reader && !reader.done) {
        reader.done = true;
        layoutReader();
      }
      return;
    }
    spokenAt = index;
    followVoice(sentence);
    const turn = ++turnNo;
    const next = (said) => {
      if (turn !== turnNo) return;
      if (said === false) {
        setVoice(false);
        showError("This browser could not read the text aloud. Another voice may work: see Options.");
        return;
      }
      speakFrom(index + 1);
    };
    speaking = true;
    // Some browsers lose the "end" of a sentence: move on anyway after more than it can have taken.
    guard = setTimeout(next, 5000 + sentence.text.length * 200);
    if (!hooks.voice?.().read(sentence.text, sentence.pitch, next)) next(true);
  }

  /** The first sentence on the page being shown, or the first of all once the passage's end is up. */
  function firstOnPage() {
    if (!reader || reader.done || reader.pageTop === null) return 0;
    const step = reader.parts.length ? reader.step : 0;
    const index = sentences().findIndex((sentence) => sentence.part >= step && placeOf(sentence).top >= reader.pageTop - 2);
    return Math.max(0, index);
  }

  /** Reads a scene when it is new; a redraw of the same one leaves the voice where it is. */
  function readScene() {
    if (!voiceOn || !reader || reader.live || reader.key === spokenKey) return;
    spokenKey = reader.key;
    hush();
    speakFrom(0);
  }

  function setVoice(on) {
    voiceOn = on;
    voiceBtn.setAttribute("aria-pressed", String(on));
    voiceBtn.textContent = on ? "Stop reading" : "Read aloud";
    hush();
    if (!on) {
      spokenKey = "";
      layoutReader();
      return;
    }
    finishTyping();
    spokenKey = reader?.key || "";
    speakFrom(firstOnPage());
  }

  /** The top and bottom of every line of text, measured down the whole feed. */
  function textLines() {
    const base = textEl.getBoundingClientRect().top - textEl.scrollTop;
    const walker = document.createTreeWalker(textEl, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const lines = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) lines.push({ top: rect.top - base, bottom: rect.bottom - base });
    }
    return lines.sort((a, b) => a.top - b.top);
  }

  const topOf = (node) => node.getBoundingClientRect().top - (textEl.getBoundingClientRect().top - textEl.scrollTop);

  /** How far down the writing goes, without the room kept under it. */
  function contentBottom() {
    const room = spacer.isConnected ? spacer.offsetHeight + (parseFloat(getComputedStyle(textEl).rowGap) || 0) : 0;
    return textEl.scrollHeight - room;
  }

  /** Shows the page the reader is on. The choices wait until the passage's end fits on screen with them. */
  function layoutReader() {
    const composer = choicesEl.parentElement;
    composer?.classList.remove("reading");
    nextBtn.hidden = true;
    textEl.style.clipPath = "";
    spacer.remove();
    showArt();
    if (textHidden || !textEl.clientHeight) return;
    if (!reader || reader.done) {
      textEl.scrollTop = textEl.scrollHeight;
      return;
    }
    readerWidth = textEl.clientWidth;
    const pad = parseFloat(getComputedStyle(textEl).paddingTop) || 0;
    if (reader.pageTop === null) reader.pageTop = reader.start > 0 && readerStartEl ? topOf(readerStartEl) : 0;
    let from = Math.max(0, reader.pageTop - pad);
    const more = reader.step < reader.parts.length - 1;
    const typing = !voiceOn && (isTyping || Boolean(toType));
    if (!more && !reader.live && !typing && textEl.scrollHeight - from <= textEl.clientHeight + 2) {
      reader.done = true;
      textEl.scrollTop = textEl.scrollHeight;
      showArt();
      return;
    }
    composer?.classList.add("reading");
    nextBtn.hidden = false; // before measuring: the button takes room from the text
    if (!isTyping) {
      const words = textEl.textContent?.trim().split(/\s+/).length || 1;
      wordHeight = textEl.scrollHeight / words;
    }
    // A paragraph that does not fit under the ones before it starts a page of its own.
    const part = reader.step > 0 ? stepBody?.children[reader.step] : null;
    if (part && textEl.scrollHeight - from > textEl.clientHeight + 2 && topOf(part) - pad > from + 1) {
      reader.pageTop = topOf(part);
      from = Math.max(0, reader.pageTop - pad);
    }
    if (textEl.scrollHeight - from <= textEl.clientHeight + 2) {
      // The page holds all there is so far: room is kept under it, so it starts where it did and fills downward.
      spacer.style.height = `${Math.max(0, from + textEl.clientHeight - textEl.scrollHeight)}px`;
      textEl.appendChild(spacer);
      textEl.scrollTop = from;
      reader.nextTop = null;
      if (reader.live && !more) nextBtn.hidden = true;
      autoRun();
      return;
    }
    textEl.scrollTop = from;
    const limit = textEl.scrollTop + textEl.clientHeight;
    const cut = textLines().find((line) => line.bottom > limit - 1);
    if (cut && cut.top - pad > textEl.scrollTop + 1) {
      // The line the screen would cut in half is left for the next page.
      reader.nextTop = cut.top;
      if (!autoOn) textEl.style.clipPath = `inset(0 0 ${Math.max(0, limit - cut.top)}px 0)`;
    } else {
      reader.nextTop = cut ? textEl.scrollTop + textEl.clientHeight : null;
    }
    if (reader.live && reader.nextTop === null && !more) nextBtn.hidden = true;
    autoRun();
  }

  function finishTyping(relayout = false) {
    if (!isTyping || !toType) return;
    const { body, text } = toType;
    toType = null;
    stopTypewriter();
    renderVnText(body, text);
    if (relayout && !autoOn) layoutReader();
  }

  function nextPage() {
    finishTyping();
    pagedAt = Date.now();
    if (!reader) return;
    // The page may have scrolled since it was laid out, so the next one is worked out from where it is now.
    if (autoOn) layoutReader();
    if (reader.done) return;
    reader.wait = null;
    reader.ending = false;
    let stepped = false;
    if (reader.nextTop !== null) reader.pageTop = reader.nextTop;
    else if (reader.step < reader.parts.length - 1) {
      stepOn();
      stepped = true;
    } else reader.done = !reader.live;
    layoutReader();
    if (stepped && !voiceOn) typeOut();
  }

  /** Brings in the next paragraph of the newest scene. It is written whole, so it can be laid out before it is typed. */
  function stepOn() {
    if (!reader || !stepBody) return;
    const had = reader.parts.slice(0, reader.step + 1).join("\n").length;
    reader.step++;
    reader.paced = 0;
    const text = reader.parts.slice(0, reader.step + 1).join("\n");
    stopTypewriter();
    stepBody.style.minHeight = "";
    renderVnText(stepBody, text);
    toType = { body: stepBody, text, from: had + 1 };
  }

  /** Next, or a tap on the text: fills a page that is still typing, and turns one that is full. */
  function advance() {
    if (isTyping) {
      const typedTo = textLines().at(-1)?.bottom ?? 0;
      if (nextBtn.hidden || reader?.nextTop == null || typedTo <= reader.nextTop) {
        pagedAt = Date.now();
        return finishTyping(true);
      }
    }
    if (nextBtn.hidden) return;
    nextPage();
    if (voiceOn && reader && !reader.done) {
      hush();
      speakFrom(firstOnPage());
    }
  }

  /** The newest scene text types itself out, in the room it will take, so the page does not move under the reader. */
  function typeOut() {
    if (!toType) return;
    const { body, text, from } = toType;
    if (body.offsetHeight) body.style.minHeight = `${body.offsetHeight}px`;
    renderVnText(body, text.slice(0, from));
    let pos = from;
    typedTo = from;
    isTyping = true;
    // With Auto on it types as fast as it is read, so that the pause after it can be short.
    const perWord = (text.length - from) / (text.slice(from).split(/\s+/).filter(Boolean).length || 1);
    let last = performance.now();
    typeTimer = window.setInterval(() => {
      const now = performance.now();
      // Capped like the scrolling, so a tab that comes back after a while does not leap ahead.
      const seconds = Math.min(1, (now - last) / 1000);
      last = now;
      let more = 3;
      if (autoOn) {
        if (autoPaused()) return;
        more = Math.min(text.length - pos, (perWord * readingSpeed * seconds) / 60);
        if (reader) reader.paced += more;
      }
      pos = Math.min(text.length, pos + more);
      typedTo = pos;
      const shown = text.slice(0, pos);
      renderVnText(body, pos < text.length ? closeOpenMarks(shown) : shown);
      if (pos >= text.length) {
        toType = null;
        stopTypewriter();
        if (!autoOn) layoutReader();
      }
    }, 22);
  }

  /** Which passage is being read, from what this render of the feed holds. */
  function followPassage(turns, liveDelta, animateLatest) {
    const count = turns.length;
    const last = turns[count - 1];
    const storyId = String(state?.storyId || "");
    // The reply to a line that cut in has arrived: nothing left to keep the reader's place for.
    if (cutFrom && (cutFrom.storyId !== storyId || (!state?.busy && count > cutFrom.turn + 2))) cutFrom = null;
    // Cut in on, the page starts at the reader's place straight away, not once the reply begins.
    const live = Boolean(state?.busy && (liveDelta || (cutFrom && last?.role === "player")));
    const key = live ? `live:${count}` : animateLatest ? `turn:${count}:${last.timestamp}` : "";
    if (key) {
      if (reader?.storyId === storyId && reader.key === key) return;
      // It begins with what the player chose or said, when that is what led to it.
      let start = live ? count : count - 1;
      if (turns[start - 1]?.role === "player") start -= 1;
      const from = cutFrom && cutFrom.turn < start ? cutFrom : null;
      reader = { storyId, key, count, start, from, live, done: false, pageTop: null, nextTop: null, wait: null, ending: false, step: 0, parts: [], paced: 0 };
    } else if (reader?.live && !state?.busy && reader.storyId === storyId && count === reader.count + 1) {
      // The text that was streaming in is now a turn: the reader stays on the page they are on.
      reader.live = false;
      reader.count = count;
      reader.key = `turn:${count}:${last.timestamp}`;
    } else if (reader && (reader.storyId !== storyId || reader.count !== count)) {
      reader = null;
    }
  }

  /** The paragraph being read when the player cut in: the next passage starts there, so the rest of the scene is not skipped. */
  let cutFrom = /** @type {{ storyId: string; turn: number; part: number } | null} */ (null);

  /** The newest scene as far as the reader has got, kept so that Next can add to it. */
  function reached(body, text) {
    if (!reader) return text;
    stepBody = body;
    reader.parts = paragraphs(text);
    reader.step = Math.max(0, Math.min(reader.step, reader.parts.length - 1));
    return reader.done ? text : reader.parts.slice(0, reader.step + 1).join("\n");
  }

  function renderStoryFeed(liveDelta = "", animateLatest = false) {
    // The page is drawn again for all sorts of news: a paragraph being typed goes on where it was.
    const interrupted = isTyping ? { reader, step: reader?.step, from: typedTo } : null;
    const resume = (body, text) => {
      if (interrupted && reader === interrupted.reader && reader?.step === interrupted.step) toType = { body, text, from: interrupted.from };
    };
    stopTypewriter();
    toType = null;
    readerStartEl = null;
    stepBody = null;
    syncLoading();
    textEl.replaceChildren();
    const turns = Array.isArray(state?.turns) ? state.turns : [];
    let lastScene = "";
    followPassage(turns, liveDelta, animateLatest);

    // A downloaded story's notice in the demo, above its first scene: in the scrolling text, so it takes no room from the choices.
    if (state?.notice) {
      const notice = document.createElement("p");
      notice.className = "story-notice";
      notice.textContent = state.notice;
      textEl.appendChild(notice);
    }

    for (let i = 0; i < turns.length; i++) {
      const turn = turns[i];
      const sceneKey = `${whenOf(turn)} · ${turn.timeOfDay} · ${turn.locationName}`;
      /** @type {HTMLElement | null} */
      let divider = null;
      // A reply that moves on carries the new scene's heading where it starts, so none goes above it.
      if (sceneKey !== lastScene && /^\[scene /m.test(turn.text)) lastScene = sceneKey;
      if (sceneKey !== lastScene) {
        const div = document.createElement("div");
        div.className = "story-scene-divider";
        div.textContent = sceneKey;
        textEl.appendChild(div);
        divider = div;
        lastScene = sceneKey;
      }
      const entry = document.createElement("div");
      entry.className = `story-entry ${turn.role}`;
      const who = document.createElement("div");
      who.className = "story-entry-speaker";
      const rawSpeaker = turn.speakerName || (turn.role === "player" ? state.protagonistName : "Narrator");
      const contentLines = turn.role === "story" ? paragraphs(turn.text).filter((line) => !/^\[scene /i.test(line)) : [];
      const firstLine = contentLines[0]?.trim() || "";
      const narrationLed =
        turn.role === "story" &&
        rawSpeaker !== "Narrator" &&
        firstLine.startsWith("*") &&
        !firstLine.startsWith("**") &&
        contentLines.some((line) => /\*\*[^*]+:\*\*/.test(line));
      who.textContent = narrationLed ? "Narrator" : rawSpeaker;
      const body = document.createElement("div");
      body.className = "story-entry-body";
      const newest = i === turns.length - 1 && turn.role === "story" && !(state?.busy && liveDelta);
      const text = newest ? reached(body, turn.text) : turn.text;
      renderVnText(body, text);
      if (animateLatest && newest && !state?.busy) toType = { body, text, from: 0 };
      else if (newest) resume(body, text);
      entry.append(who, body);
      textEl.appendChild(entry);
      if (i === reader?.start) readerStartEl = divider || entry;
      if (reader && i === reader.from?.turn && body.children[reader.from.part]) readerStartEl = /** @type {HTMLElement} */ (body.children[reader.from.part]);
    }
    if (state?.busy && liveDelta) {
      const entry = document.createElement("div");
      entry.className = "story-entry story streaming";
      const who = document.createElement("div");
      who.className = "story-entry-speaker";
      who.textContent = state.speakerName || "Narrator";
      const body = document.createElement("div");
      body.className = "story-entry-body";
      const text = closeOpenMarks(reached(body, liveDelta));
      renderVnText(body, text);
      resume(body, text);
      entry.append(who, body);
      textEl.appendChild(entry);
      if (reader && reader.start >= turns.length) readerStartEl = entry;
    }
  }

  function showError(msg) {
    errorEl.textContent = msg || "";
    errorEl.hidden = !msg;
  }

  /** The story whose card is asking how a new game starts (fresh, or from a finished game of the story it continues), or "". */
  let carryAsk = "";

  function renderPicker() {
    pickerList.replaceChildren();
    if (!catalog.length) {
      const empty = document.createElement("p");
      empty.className = "story-empty";
      empty.textContent = "No scenarios found in stories/ or data/stories/.";
      pickerList.appendChild(empty);
      return;
    }
    for (const item of catalog) {
      const card = document.createElement("div");
      card.className = "story-card";

      const head = document.createElement("div");
      head.className = "story-card-head";
      const h3 = document.createElement("h3");
      h3.textContent = item.title;
      head.appendChild(h3);
      if (item.subtitle) {
        const sub = document.createElement("span");
        sub.className = "story-card-sub";
        sub.textContent = item.subtitle;
        head.appendChild(sub);
      }
      card.appendChild(head);

      const blurb = document.createElement("p");
      blurb.className = "story-card-blurb";
      blurb.textContent = item.blurb;
      card.appendChild(blurb);

      const castRow = document.createElement("div");
      castRow.className = "story-card-cast";
      castRow.textContent = `Cast: ${item.characters.map((c) => c.name).join(", ")}`;
      card.appendChild(castRow);

      const nameRow = document.createElement("label");
      nameRow.className = "story-name-row";
      nameRow.textContent = "Your name: ";
      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.maxLength = 24;
      nameInput.value = item.autoSaveSummary?.protagonistName || item.defaultProtagonistName || "Ren";
      nameInput.placeholder = item.defaultProtagonistName || "Ren";
      nameRow.appendChild(nameInput);
      // A story can play a named character (its protagonist has a fixed name): then there is nothing to type.
      if (item.fixedProtagonistName) {
        nameRow.textContent = `You play ${item.defaultProtagonistName}.`;
      }
      card.appendChild(nameRow);

      const actions = document.createElement("div");
      actions.className = "story-card-actions";

      if (item.hasAutoSave && item.autoSaveSummary) {
        const cont = document.createElement("button");
        cont.type = "button";
        cont.className = "primary";
        cont.textContent = `Continue (${whenOf(item.autoSaveSummary)} · ${item.autoSaveSummary.timeOfDay})`;
        cont.addEventListener("click", () => {
          showError("");
          inPicker = false;
          picker.hidden = true;
          stage.hidden = false;
          setTextHidden(false);
          hooks.send({ type: "story-resume", storyId: item.id, slot: "auto" });
        });
        actions.appendChild(cont);
      }

      const startBtn = document.createElement("button");
      startBtn.type = "button";
      startBtn.className = item.hasAutoSave ? "ghost" : "primary";
      startBtn.textContent = item.hasAutoSave ? "New game" : "Start story";
      const begin = (carry) => {
        showError("");
        inPicker = false;
        picker.hidden = true;
        stage.hidden = false;
        setTextHidden(false);
        hooks.send({ type: "story-start", storyId: item.id, protagonistName: nameInput.value.trim() || item.defaultProtagonistName, ...(carry ? { carry } : {}) });
      };
      // A story that continues another asks first: fresh, or from a finished game of the earlier one.
      startBtn.addEventListener("click", () => {
        if (!item.carryOver) return begin();
        carryAsk = item.id;
        carryChoice(item, actions, begin);
      });
      actions.appendChild(startBtn);

      card.appendChild(actions);
      // The question stays open when the list is drawn again (a catalog comes after every scene and save).
      if (item.carryOver && carryAsk === item.id) carryChoice(item, actions, begin);
      pickerList.appendChild(card);
    }
  }

  /**
   * The question a new game of a continuing story asks, in place of the card's buttons: start fresh, or from one of the finished saves of
   * the story it continues, each named by its ending, its date and the values it brings.
   */
  function carryChoice(item, actions, begin) {
    const box = document.createElement("div");
    box.className = "story-carry";
    const q = document.createElement("p");
    q.className = "story-carry-question";
    q.textContent = `This story continues ${item.carryOver.fromTitle}. How do you want to start?`;
    box.appendChild(q);
    const option = (label, detail, carry, primary) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `story-carry-option ${primary ? "primary" : "ghost"}`;
      const title = document.createElement("span");
      title.textContent = label;
      btn.appendChild(title);
      if (detail) {
        const small = document.createElement("small");
        small.textContent = detail;
        btn.appendChild(small);
      }
      btn.addEventListener("click", () => {
        carryAsk = "";
        begin(carry);
      });
      box.appendChild(btn);
    };
    const names = Object.fromEntries((item.characters || []).map((c) => [c.id, c.name]));
    const saves = item.carryOver.saves || [];
    const valuesOf = (affection) =>
      Object.entries(affection || {})
        .filter(([id, n]) => names[id] && n)
        .map(([id, n]) => `${names[id]} ${n > 0 ? "+" : ""}${n}`)
        .join(" · ");
    const fresh = item.carryOver;
    option(
      fresh.freshLabel,
      [fresh.freshEnding && `As if it ended “${fresh.freshEnding}”`, valuesOf(fresh.freshAffection) || "everyone starts at 0"].filter(Boolean).join(" · "),
      "fresh",
      !saves.length,
    );
    saves.forEach((save, i) => {
      const values = valuesOf(save.affection);
      const date = new Date(save.updatedAt).toLocaleDateString();
      option(`Continue from: ${save.ending.title}`, [date, values].filter(Boolean).join(" · "), save.key, i === 0);
    });
    if (!saves.length) {
      const none = document.createElement("p");
      none.className = "story-carry-none";
      none.textContent = `No finished game of ${item.carryOver.fromTitle} was found here. Play it to an ending to carry your choices over.`;
      box.appendChild(none);
    }
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "ghost";
    cancel.textContent = "Back";
    cancel.addEventListener("click", () => {
      carryAsk = "";
      box.replaceWith(actions);
    });
    box.appendChild(cancel);
    actions.replaceWith(box);
    box.querySelector("button")?.focus();
  }

  const megabytes = (bytes) => `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

  function renderRemote() {
    remoteEl.replaceChildren();
    const head = document.createElement("h3");
    head.textContent = "Stories to download";
    remoteEl.appendChild(head);
    if (!remote.open) {
      const p = document.createElement("p");
      p.className = "story-remote-note";
      p.textContent = "More stories, such as fan stories that cannot come with the app, are on the packs site. Opening the list fetches it from there, which sees your IP address.";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ghost";
      btn.textContent = "Show stories to download…";
      btn.addEventListener("click", () => {
        remote.open = true;
        remote.loading = true;
        remote.error = "";
        renderRemote();
        hooks.send({ type: "story-remote" });
      });
      remoteEl.append(p, btn);
      return;
    }
    if (remote.loading) {
      const p = document.createElement("p");
      p.className = "story-remote-note";
      p.textContent = "Loading the list…";
      remoteEl.appendChild(p);
      return;
    }
    if (remote.error || !remote.stories.length) {
      const p = document.createElement("p");
      p.className = "story-remote-note";
      p.textContent = remote.error || "There are no stories to download yet.";
      remoteEl.appendChild(p);
      return;
    }
    for (const item of remote.stories) {
      const card = document.createElement("div");
      card.className = "story-card story-remote-card";
      card.dataset.story = item.id;
      const top = document.createElement("div");
      top.className = "story-card-head";
      const h = document.createElement("h3");
      h.textContent = item.title;
      top.appendChild(h);
      if (item.subtitle) {
        const sub = document.createElement("span");
        sub.className = "story-card-sub";
        sub.textContent = item.subtitle;
        top.appendChild(sub);
      }
      card.appendChild(top);
      if (item.blurb) {
        const blurb = document.createElement("p");
        blurb.className = "story-card-blurb";
        blurb.textContent = item.blurb;
        card.appendChild(blurb);
      }
      for (const line of [item.notice, item.credit, item.aiMade ? "Its pictures were made with an image model." : ""]) {
        if (!line) continue;
        const small = document.createElement("p");
        small.className = "story-remote-note";
        small.textContent = line;
        card.appendChild(small);
      }
      const row = document.createElement("div");
      row.className = "story-card-actions";
      const status = document.createElement("span");
      status.className = "story-remote-status";
      const progress = remote.progress[item.id];
      if (progress?.error) {
        const err = document.createElement("p");
        err.className = "story-remote-ask";
        err.textContent = progress.text;
        card.appendChild(err);
      }
      if (progress && !progress.error) {
        status.textContent = progress.text;
        row.appendChild(status);
      } else if (remote.asking === item.id) {
        const ask = document.createElement("p");
        ask.className = "story-remote-ask";
        ask.textContent = `${item.update ? `Update ${item.title} from version ${item.installed} to ${item.version}` : `Download ${item.title}`}? It is ${megabytes(item.bytes)}, fetched from ${item.host}, which sees your IP address. ${item.saved || "It is checked before it is saved in data/stories on this computer."}`;
        const yes = document.createElement("button");
        yes.type = "button";
        yes.className = "primary";
        yes.textContent = `${item.update ? "Update" : "Download"} ${megabytes(item.bytes)}`;
        yes.addEventListener("click", () => {
          remote.asking = "";
          remote.progress[item.id] = { text: "Downloading…" };
          renderRemote();
          hooks.send({ type: "story-install", storyId: item.id });
        });
        const no = document.createElement("button");
        no.type = "button";
        no.className = "ghost";
        no.textContent = "Not now";
        no.addEventListener("click", () => {
          remote.asking = "";
          renderRemote();
        });
        card.appendChild(ask);
        row.append(yes, no);
      } else if (item.blocked) {
        status.textContent = `A story folder called ${item.id} is already in data/stories, so this one cannot be downloaded over it.`;
        row.appendChild(status);
      } else if (item.installed && !item.update) {
        status.textContent = `Downloaded (version ${item.installed}): it is in the list above.`;
        row.appendChild(status);
      } else {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = item.update ? "primary" : "ghost";
        btn.textContent = item.update ? `Update to version ${item.version} (${megabytes(item.bytes)})` : `Download (${megabytes(item.bytes)})`;
        btn.addEventListener("click", () => {
          delete remote.progress[item.id];
          remote.asking = item.id;
          renderRemote();
        });
        row.appendChild(btn);
      }
      card.appendChild(row);
      remoteEl.appendChild(card);
    }
  }

  /** Where each picture's figure starts, as a share of its height, so a phone can frame her from the head down. */
  const figureTops = new Map();

  /** @param {HTMLImageElement} img */
  function measureTop(img) {
    const canvas = document.createElement("canvas");
    canvas.width = 48;
    canvas.height = 96;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return 0;
    try {
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 3; i < data.length; i += 4) if (data[i] > 40) return Math.floor(i / 4 / canvas.width) / canvas.height;
    } catch {}
    return 0;
  }

  /** One figure top for the whole scene, the tallest one's, so people keep their heights beside each other. */
  function frameSprites() {
    const urls = activeSprites.map((sprite) => sprite.baseUrl);
    spritesEl.dataset.count = String(urls.length);
    const apply = () => {
      const known = urls.filter((url) => figureTops.has(url)).map((url) => figureTops.get(url));
      spritesEl.style.setProperty("--figure-top", String(known.length ? Math.min(...known) : 0));
    };
    for (const sprite of activeSprites) {
      if (figureTops.has(sprite.baseUrl)) continue;
      sprite.img.addEventListener(
        "load",
        () => {
          figureTops.set(sprite.baseUrl, measureTop(sprite.img));
          apply();
        },
        { once: true },
      );
    }
    apply();
  }

  const tabIcon = /** @type {HTMLLinkElement | null} */ (document.querySelector('link[rel="icon"]'));
  const plainIcon = tabIcon?.getAttribute("href") || "";
  let iconFor = "";

  /** The tab's icon: the face at the top of a figure's picture, or the page's own for "". @param {string} url */
  function setTabIcon(url) {
    if (!tabIcon || url === iconFor) return;
    iconFor = url;
    tabIcon.setAttribute("href", plainIcon);
    if (!url) return;
    const img = new Image();
    img.onload = () => {
      if (iconFor !== url) return;
      const side = Math.min(img.naturalWidth, img.naturalHeight * 0.21);
      const top = Math.max(0, measureTop(img) * img.naturalHeight - side * 0.04);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      const context = canvas.getContext("2d");
      if (!context) return;
      // On a disc of its own, so that pale hair shows on a light tab bar and dark hair on a dark one.
      context.arc(32, 32, 32, 0, 2 * Math.PI);
      context.clip();
      context.fillStyle = "#6d5f92";
      context.fillRect(0, 0, 64, 64);
      context.drawImage(img, (img.naturalWidth - side) / 2, top, side, side, 0, 0, 64, 64);
      try {
        tabIcon.setAttribute("href", canvas.toDataURL("image/png"));
      } catch {} // a picture from another site cannot be read back: the page keeps its own icon
    };
    img.src = url;
  }

  /** While a story is on screen the tab carries its title and its lead's face; otherwise the page's own. */
  function syncPage() {
    const on = Boolean(active && !inPicker && state);
    hooks.page?.(on ? state.title : null);
    setTabIcon(on ? state.iconImageUrl || "" : "");
  }

  /** On a phone the top bar's buttons are a menu. @param {boolean} open */
  function setMenu(open) {
    el("story-menu").closest(".story-bar")?.classList.toggle("menu-open", open);
    el("story-menu").setAttribute("aria-expanded", String(open));
  }

  function applyFooter() {
    protagWrap.classList.toggle("folded", footerFolded);
    const button = el("story-toggle-footer");
    button.textContent = footerFolded ? "▴" : "▾";
    const label = footerFolded ? "Show the bar" : "Hide this bar";
    button.setAttribute("aria-expanded", String(!footerFolded));
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  }

  /** @param {boolean} hidden */
  function setTextHidden(hidden) {
    textHidden = hidden;
    stage.classList.toggle("text-hidden", hidden);
    const button = el("story-toggle-text");
    button.textContent = hidden ? "Show text" : "Hide text";
    button.setAttribute("aria-pressed", String(hidden));
    if (!hidden) layoutReader();
  }

  /** Whether the picture or the characters are showing, where the player swapped them: for one paragraph. */
  let pictureChoice = /** @type {boolean | null} */ (null);
  let pictureKey = "";
  /** The picture on show or on its way ("" for the characters). */
  let shownPicture = "";

  /**
   * Which of the picture and the characters goes with the paragraph being read. A scene's opening has its pictures on the
   * paragraphs they show, an ending its illustration on the last one; everything else, a reply being written too, has the
   * characters.
   */
  function showArt() {
    if (!state) return;
    drawStage();
    const turns = Array.isArray(state.turns) ? state.turns : [];
    const stepping = Boolean(reader && !reader.done && reader.parts.length);
    const count = reader?.parts.length || paragraphs(turns.at(-1)?.text).length;
    const index = stepping ? reader.step : count - 1;
    const writing = Boolean(state.busy || reader?.live);
    const ending = !writing && state.ending && state.endingImageUrl ? state.endingImageUrl : null;
    const shot = writing ? null : (state.sceneShots || []).find((s) => (s.at < 0 ? count - 1 : s.at) === index)?.url;
    const own = (index === count - 1 ? ending : null) ?? shot ?? null;
    // Another picture can be asked for once the whole passage is up, so that none is given away early.
    const spare = stepping || writing ? null : (ending ?? state.sceneImageUrl ?? null);
    const key = `${state.storyId}/${turns.length}/${index}`;
    if (key !== pictureKey) [pictureKey, pictureChoice] = [key, null];
    const picture = pictureChoice === false ? null : (own ?? (pictureChoice ? spare : null));
    const swap = el("story-toggle-picture");
    swap.hidden = !(own || spare);
    swap.textContent = picture ? "Show characters" : "Show picture";
    showPicture(picture || "", picture === ending && ending ? state.ending.title || "Ending illustration" : state.locationName || "Scene illustration", picture !== ending);
  }

  /** Fades from what is showing to a picture, or back to the characters. */
  function showPicture(url, alt, wide) {
    if (url === shownPicture) return;
    shownPicture = url;
    const clear = () => {
      for (const old of cgWrap.querySelectorAll("img:not(.leaving)")) {
        old.classList.add("leaving");
        setTimeout(() => old.remove(), 500);
      }
    };
    if (!url) {
      cgWrap.classList.add("off");
      spritesEl.classList.remove("off");
      clear();
      return;
    }
    const img = document.createElement("img");
    img.src = url;
    img.alt = alt;
    // Swapped in once it has arrived, so the characters do not leave an empty stage behind them.
    const bring = () => {
      if (shownPicture !== url) return;
      clear();
      cgWrap.classList.toggle("scene", wide);
      cgWrap.appendChild(img);
      cgWrap.classList.remove("off");
      spritesEl.classList.add("off");
    };
    img.decode().then(bring, bring);
  }

  /** What was last drawn on the stage, so it is not drawn again (and its animations started over) for every page turn. */
  let drawnStage = /** @type {string | null} */ (null);

  /**
   * Where the story is and who is there. A reply that moves on starts in the scene it answers: that one stays until the
   * reader gets to the new scene's heading.
   */
  function drawStage() {
    if (!state) return;
    const held = Boolean(state.before && reader && !reader.done && reader.parts.length && reader.step < state.before.at);
    const key = held ? "before" : "now";
    if (drawnStage === key) return;
    drawnStage = key;
    const view = held ? state.before : state;
    syncLoading();
    const hudText = `${whenOf(view)} · ${view.timeOfDay} · ${view.locationName}`;
    hudEl.textContent = hudText;
    hudEl.title = hudText;

    // Background (real image -> location placeholder gradient -> transparent default on bg=none)
    if (view.bgUrl) {
      bgEl.style.backgroundImage = `url("${view.bgUrl}")`;
      bgEl.classList.add("has-bg");
    } else if (view.bgPlaceholder) {
      bgEl.style.backgroundImage = view.bgPlaceholder;
      bgEl.classList.add("has-bg");
    } else {
      bgEl.style.backgroundImage = "";
      bgEl.classList.remove("has-bg");
    }

    // The characters are always set out; a picture, when there is one for the paragraph being read, covers them (showArt).
    stopAnimations();
    for (const url of [state.endingImageUrl, ...(state.sceneShots || []).map((s) => s.url)]) if (url) new Image().src = url;
    spritesEl.replaceChildren();
    const cast = Array.isArray(view.cast) ? view.cast : [];
    for (const member of cast) {
      const wrap = document.createElement("div");
      wrap.className = `story-sprite slot-${member.slot}${member.speaking ? " speaking" : " dimmed"}`;
      if (member.imageUrl) {
        const img = document.createElement("img");
        img.src = member.imageUrl;
        img.alt = `${member.name} (${member.emotion})`;
        wrap.appendChild(img);
        activeSprites.push({
          img,
          baseUrl: member.imageUrl,
          blinkUrl: member.blinkUrl || null,
          talkUrls: Array.isArray(member.talkUrls) ? member.talkUrls : [],
          altUrl: member.altUrl || null,
          speaking: Boolean(member.speaking),
        });
      } else {
        const badge = document.createElement("div");
        badge.className = "story-sprite-fallback";
        badge.textContent = member.name;
        wrap.appendChild(badge);
      }
      spritesEl.appendChild(wrap);
    }
    frameSprites();
    startSpriteAnimations();
  }

  function renderStage() {
    if (!state) return;
    syncPage();
    drawnStage = null;

    // The player bar below the choices: portrait (a silhouette when the pack is not installed), name, and in the demo its note.
    protagLabel.textContent = state.protagonistName;
    if (state.protagonistImageUrl) {
      protagImg.src = state.protagonistImageUrl;
      protagImg.alt = state.protagonistName;
      protagImg.hidden = false;
      protagPlaceholder.hidden = true;
    } else {
      protagImg.hidden = true;
      protagPlaceholder.hidden = false;
    }
    protagWrap.hidden = false;

    // Scrollable story feed (typewriter reveal when a fresh story turn arrives)
    const turns = Array.isArray(state.turns) ? state.turns : [];
    const lastTurn = turns[turns.length - 1];
    const turnKey = lastTurn ? `${state.storyId}:${turns.length}:${lastTurn.timestamp}` : "";
    const shouldAnimate = Boolean(lastTurn && lastTurn.role === "story" && !state.busy && turnKey !== lastAnimatedTurnKey);
    if (turnKey) lastAnimatedTurnKey = turnKey;
    renderStoryFeed(streamingText, shouldAnimate);

    // Input controls: classic clickable choices in the offline browser demo, free-form text in the full app
    if (state.demoMode) {
      form.hidden = true;
      choicesEl.replaceChildren();
      const choices = Array.isArray(state.choices) ? state.choices : [];
      for (const ch of choices) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "story-choice-btn";
        btn.textContent = ch.label;
        btn.addEventListener("click", () => {
          if (Date.now() - pagedAt < 450) return;
          showError("");
          hooks.send({ type: "story-choose", index: ch.index });
        });
        choicesEl.appendChild(btn);
      }
      choicesEl.hidden = choices.length === 0;
      demoNoteEl.replaceChildren();
      demoNoteEl.appendChild(
        document.createTextNode(choices.length ? "Browser demo: pick a choice above. " : "Browser demo: ending reached. "),
      );
      const link = document.createElement("a");
      link.href = state.demoDownloadUrl || "https://rhedak.github.io/anime_ai_companion/download.html";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Download the full app";
      demoNoteEl.appendChild(link);
      demoNoteEl.appendChild(document.createTextNode(" to type your own free-form answers and improvise with an AI brain."));
      demoNoteEl.hidden = false;
    } else {
      choicesEl.hidden = true;
      demoNoteEl.hidden = true;
      form.hidden = false;
      input.disabled = Boolean(state.busy);
      sendBtn.hidden = Boolean(state.busy);
      stopBtn.hidden = !state.busy;
    }

    // Ending banner
    if (state.ending) {
      endingTitle.textContent = `Ending reached: ${state.ending.title}`;
      endingBanner.hidden = false;
    } else {
      endingBanner.hidden = true;
    }

    // Far divergence -> suggest Work mode
    handoffBanner.hidden = !state.suggestWorkMode;

    // Last, when the choices and banners have their room: which page of the text is shown.
    layoutReader();
    // Read aloud sets its own pace, so the text is there whole.
    if (voiceOn) readScene();
    else typeOut();

    // Save/Load slots drawer
    slotsList.replaceChildren();
    const slotIds = ["slot-1", "slot-2", "slot-3"];
    for (const slotId of slotIds) {
      const existing = (state.slots || []).find((s) => s.slot === slotId);
      const row = document.createElement("div");
      row.className = "story-slot-row";
      const info = document.createElement("div");
      info.className = "story-slot-info";
      info.textContent = existing
        ? `${existing.label}: ${existing.protagonistName} · ${whenOf(existing)} ${existing.timeOfDay} (${existing.locationName})`
        : `${slotId.replace("slot-", "Slot ")}: empty`;
      const btns = document.createElement("div");
      btns.className = "story-slot-btns";
      const saveB = document.createElement("button");
      saveB.type = "button";
      saveB.className = "ghost";
      saveB.textContent = "Save";
      saveB.addEventListener("click", () => hooks.send({ type: "story-save", slot: slotId }));
      btns.appendChild(saveB);
      if (existing) {
        const loadB = document.createElement("button");
        loadB.type = "button";
        loadB.className = "primary";
        loadB.textContent = "Load";
        loadB.addEventListener("click", () => {
          closeDrawers();
          inPicker = false;
          picker.hidden = true;
          stage.hidden = false;
          hooks.send({ type: "story-resume", storyId: state.storyId, slot: slotId });
        });
        btns.appendChild(loadB);
        const delB = document.createElement("button");
        delB.type = "button";
        delB.className = "ghost";
        delB.textContent = "Delete";
        delB.addEventListener("click", () => {
          hooks.send({ type: "story-delete-save", storyId: state.storyId, slot: slotId });
        });
        btns.appendChild(delB);
      }
      row.append(info, btns);
      slotsList.appendChild(row);
    }

    // Status inspector
    const affPairs = Object.entries(state.affection || {})
      .map(([k, v]) => `${k}: ${v}`)
      .join("  ·  ");
    const flags = (state.flags || []).length ? state.flags.join(", ") : "(none)";
    statusBody.textContent =
      `Story: ${state.title} (${state.storyId})\n` +
      `Beat: ${state.beatId}  |  ${whenOf(state)} · ${state.timeOfDay} · ${state.locationName}\n` +
      `Protagonist: ${state.protagonistName}\n` +
      `${state.affectionLabel || "Affection"}: ${affPairs || "(none)"}\n` +
      `Flags: ${flags}\n` +
      `Improv turns on beat: ${state.improvTurns}/${state.maxImprovTurns}` +
      (state.workModeHandoff === false ? "" : `  |  Divergence: ${state.divergenceScore}/${state.divergenceThreshold}`);
  }

  // Wire buttons
  el("story-exit-chat").addEventListener("click", () => hooks.onExit("chat"));
  el("story-exit-work").addEventListener("click", () => hooks.onExit("work"));
  el("story-open-picker").addEventListener("click", () => {
    closeDrawers();
    setVoice(false);
    inPicker = true;
    picker.hidden = false;
    stage.hidden = true;
    syncPage();
    hooks.send({ type: "story-catalog" });
  });
  el("story-toggle-slots").addEventListener("click", () => {
    const next = slotsDrawer.hidden;
    closeDrawers();
    slotsDrawer.hidden = !next;
  });
  el("story-toggle-status").addEventListener("click", () => {
    const next = statusDrawer.hidden;
    closeDrawers();
    statusDrawer.hidden = !next;
  });
  applyFooter();
  el("story-menu").addEventListener("click", () => setMenu(el("story-menu").getAttribute("aria-expanded") !== "true"));
  // A tap anywhere else, a menu entry included, closes it.
  document.addEventListener("click", (event) => {
    if (event.target !== el("story-menu")) setMenu(false);
  });
  el("story-toggle-footer").addEventListener("click", () => {
    footerFolded = !footerFolded;
    try {
      localStorage.setItem("storyFooterFolded", footerFolded ? "1" : "0");
    } catch {}
    applyFooter();
    layoutReader();
  });
  nextBtn.addEventListener("click", advance);
  showAuto();
  autoBtn.addEventListener("click", toggleAuto);
  textEl.addEventListener("touchstart", () => (holding = true), { passive: true });
  for (const type of ["touchend", "touchcancel"]) {
    textEl.addEventListener(type, () => {
      holding = false;
      // Left where the reader put it for a moment.
      if (reader && reader.wait !== null) reader.wait = Math.max(reader.wait, 2);
    }, { passive: true });
  }
  textEl.addEventListener("wheel", () => {
    if (reader) reader.wait = Math.max(reader.wait ?? 0, 2);
  }, { passive: true });
  const speed = /** @type {HTMLInputElement} */ (el("story-speed"));
  const speedValue = el("story-speed-value");
  speed.value = String(readingSpeed);
  speedValue.textContent = `${readingSpeed} words a minute`;
  speed.addEventListener("input", () => {
    readingSpeed = Number(speed.value);
    // A wait worked out at the old speed is worked out again.
    if (reader) [reader.wait, reader.ending] = [null, false];
    speedValue.textContent = `${readingSpeed} words a minute`;
    try {
      localStorage.setItem("storyReadingSpeed", speed.value);
    } catch {}
  });
  const voiceSelect = /** @type {HTMLSelectElement} */ (el("story-voice"));
  const rateSelect = /** @type {HTMLSelectElement} */ (el("story-voice-rate"));
  /** The voice and its speed are the chat's own settings, listed here too. */
  function fillVoiceOptions() {
    const voice = hooks.voice?.();
    el("story-voice-options").hidden = !voice?.supported;
    if (!voice?.supported) return;
    voiceSelect.replaceChildren(new Option("This device's usual voice", ""));
    for (const item of voice.voices(navigator.language)) voiceSelect.add(new Option(item.label, item.uri));
    voiceSelect.value = voice.voiceURI;
    rateSelect.replaceChildren(...RATES.map((rate) => new Option(`${rate}×`, String(rate))));
    rateSelect.value = String(voice.rate);
  }
  voiceSelect.addEventListener("change", () => hooks.voice?.().setVoice(voiceSelect.value));
  rateSelect.addEventListener("change", () => hooks.voice?.().setRate(Number(rateSelect.value)));
  /** The page's own Brain menu, offered here too, because Story mode has no composer to hold it. */
  const brainSelect = /** @type {HTMLSelectElement} */ (el("story-brain"));
  const brainHint = el("story-brain-hint");
  const brainHintText = brainHint.textContent;
  let brainAsked = 0;

  function fillBrainOptions() {
    const brains = hooks.brain?.();
    el("story-brain-options").hidden = !brains || Boolean(state?.demoMode);
    brainHint.textContent = brainHintText;
    if (!brains) return;
    brainSelect.replaceChildren(...brains.options.map((o) => new Option(o.label, o.value, false, o.value === brains.value)));
  }

  brainSelect.addEventListener("change", () => {
    brainAsked = Date.now();
    brainHint.textContent = brainHintText;
    hooks.setBrain?.(brainSelect.value);
  });

  el("story-toggle-options").addEventListener("click", () => {
    const next = optionsDrawer.hidden;
    closeDrawers();
    fillVoiceOptions();
    fillBrainOptions();
    optionsDrawer.hidden = !next;
  });
  el("story-options-close").addEventListener("click", () => (optionsDrawer.hidden = true));
  // A tap on the text does what a visual novel does: finishes the line being typed, then turns the page.
  textEl.addEventListener("click", (event) => {
    if (/** @type {HTMLElement} */ (event.target).closest("a, button") || window.getSelection()?.toString()) return;
    advance();
  });
  // Scrolling by hand takes over: nothing stays cut off, and reaching the end brings the choices.
  let byHand = false;
  for (const type of ["wheel", "touchmove"]) {
    textEl.addEventListener(type, () => {
      byHand = true;
      textEl.style.clipPath = "";
    }, { passive: true });
  }
  textEl.addEventListener("scroll", () => {
    if (!byHand || !reader || reader.done || reader.live || nextBtn.hidden || reader.step < reader.parts.length - 1) return;
    if (textEl.scrollTop + textEl.clientHeight < textEl.scrollHeight - 4) return;
    byHand = false;
    reader.done = true;
    layoutReader();
  });
  nextBtn.addEventListener("pointerdown", () => (byHand = false));
  window.addEventListener("resize", () => {
    if (!active || inPicker) return;
    // Another width means other line breaks, so the passage is read from its start again.
    if (reader && !reader.done && textEl.clientWidth !== readerWidth) reader.pageTop = null;
    layoutReader();
  });
  voiceBtn.addEventListener("click", () => setVoice(!voiceOn));
  // The voice is made after this screen is: asked for once the page has finished setting up.
  setTimeout(() => (voiceBtn.hidden = !hooks.voice?.().supported));
  el("story-toggle-text").addEventListener("click", () => setTextHidden(!textHidden));
  el("story-toggle-picture").addEventListener("click", () => {
    pictureChoice = el("story-toggle-picture").textContent === "Show picture";
    showArt();
  });
  // With the text away, a tap anywhere on the picture brings it back.
  stage.addEventListener("click", (event) => {
    if (textHidden && !(/** @type {HTMLElement} */ (event.target).closest(".story-view-btns"))) setTextHidden(false);
  });
  el("story-slots-close").addEventListener("click", () => (slotsDrawer.hidden = true));
  el("story-status-close").addEventListener("click", () => (statusDrawer.hidden = true));
  el("story-ending-picker").addEventListener("click", () => {
    closeDrawers();
    stopAnimations();
    stopTypewriter();
    setVoice(false);
    inPicker = true;
    picker.hidden = false;
    stage.hidden = true;
    syncPage();
    hooks.send({ type: "story-catalog" });
  });
  el("story-credits-open").addEventListener("click", () => openCredits());
  el("story-credits-close").addEventListener("click", () => (creditsEl.hidden = true));
  el("story-credits-picker").addEventListener("click", () => {
    closeDrawers();
    stopAnimations();
    stopTypewriter();
    setVoice(false);
    inPicker = true;
    picker.hidden = false;
    stage.hidden = true;
    syncPage();
    hooks.send({ type: "story-catalog" });
  });
  el("story-handoff-btn").addEventListener("click", () => {
    hooks.send({ type: "story-work-handoff" });
    hooks.onExit("work");
  });
  el("story-handoff-dismiss").addEventListener("click", () => {
    handoffBanner.hidden = true;
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    showError("");
    input.value = "";
    streamingText = "";
    // Sent with paragraphs of the scene still to come: it cuts in. All of the scene then shows, from where the reader was.
    const cutIn = Boolean(reader && !reader.done && reader.step < reader.parts.length - 1);
    cutFrom = cutIn ? { storyId: String(state?.storyId || ""), turn: reader.count - 1, part: reader.step } : null;
    hooks.send({ type: "story-send", text, ...(cutIn ? { cutIn: true } : {}) });
  });
  stopBtn.addEventListener("click", () => hooks.send({ type: "story-stop" }));
  document.addEventListener("keydown", (e) => {
    if (!active || e.key !== "Escape") return;
    setMenu(false);
    closeDrawers();
  });

  return {
    isActive: () => active,
    enter() {
      active = true;
      shell.hidden = false;
      closeDrawers();
      showError("");
      hooks.send({ type: "story-catalog" });
      if (state && !inPicker) {
        picker.hidden = true;
        stage.hidden = false;
        renderStage();
      } else {
        inPicker = true;
        picker.hidden = false;
        stage.hidden = true;
        syncPage();
      }
    },
    exit() {
      active = false;
      stopAnimations();
      stopTypewriter();
      setVoice(false);
      shell.hidden = true;
      closeDrawers();
      syncPage();
    },
    /** The server's answer to a change of brain made under Options: what it said (the chat it is written in is out of sight)... */
    brainNotice(text) {
      if (Date.now() - brainAsked > 5000) return;
      brainHint.textContent = String(text || "");
      const brains = hooks.brain?.();
      if (brains) brainSelect.value = brains.value;
    },
    /** ...and which brain it is now. */
    brainChanged() {
      const brains = hooks.brain?.();
      if (brains) brainSelect.value = brains.value;
    },
    handleMessage(msg) {
      if (msg.type === "story-catalog") {
        catalog = Array.isArray(msg.stories) ? msg.stories : [];
        // The demo's link to a continuing story, with a finished game of the earlier one here: ask on its card.
        if (typeof msg.ask === "string" && catalog.some((item) => item.id === msg.ask && item.carryOver)) {
          carryAsk = msg.ask;
          inPicker = true;
          picker.hidden = false;
          stage.hidden = true;
        }
        renderPicker();
        renderRemote();
        return true;
      }
      if (msg.type === "story-remote") {
        remote.loading = false;
        remote.error = typeof msg.error === "string" ? msg.error : "";
        remote.stories = Array.isArray(msg.stories) ? msg.stories : [];
        for (const [id, p] of Object.entries(remote.progress)) if (!p.error) delete remote.progress[id];
        renderRemote();
        return true;
      }
      if (msg.type === "story-install-progress" && typeof msg.id === "string") {
        if (msg.phase === "download" && typeof msg.total === "number" && msg.total > 0) remote.progress[msg.id] = { text: `Downloading… ${Math.floor(((msg.received || 0) / msg.total) * 100)}%` };
        else if (msg.phase === "verify" || msg.phase === "restore") remote.progress[msg.id] = { text: "Checking…" };
        else if (msg.phase === "done") remote.progress[msg.id] = { text: "Installed." };
        else if (msg.phase === "error") remote.progress[msg.id] = { text: String(msg.message || "The download failed."), error: true };
        renderRemote();
        return true;
      }
      if (msg.type === "story-state") {
        const wasBusy = Boolean(state?.busy);
        const streamed = streamingText;
        state = msg.state;
        if (msg.open) {
          inPicker = false; // a link goes to the scene, not the list
          picker.hidden = true;
        }
        if (!state?.busy) {
          // The scene text was already shown as it streamed in: render this turn whole instead of typing it out a second time
          // after the scene/background change.
          const turns = Array.isArray(state?.turns) ? state.turns : [];
          const last = turns[turns.length - 1];
          if (streamed && last && last.role === "story") {
            lastAnimatedTurnKey = `${state.storyId}:${turns.length}:${last.timestamp}`;
          }
          streamingText = "";
        }
        if (active && state && !inPicker) {
          picker.hidden = true;
          stage.hidden = false;
          renderStage();
          if (wasBusy && !state.busy) input.focus();
        }
        return true;
      }
      if (msg.type === "story-delta") {
        streamingText = String(msg.text || "");
        if (active && state && !inPicker) {
          renderStoryFeed(streamingText);
          layoutReader();
          if (!voiceOn) typeOut();
        }
        return true;
      }
      if (msg.type === "story-error") {
        showError(String(msg.message || "Story error"));
        return true;
      }
      return false;
    },
  };
}
