/**
 * Visual-novel Story mode controller (`public/story.js`).
 * Pure DOM text rendering (no HTML injection from model output).
 */

import { closeOpenMarks } from "./narration.js";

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
    const p = document.createElement("p");
    const line = lines[i];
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
  const cgImg = /** @type {HTMLImageElement} */ (el("story-cg-img"));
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
  const demoNoteEl = el("story-demo-note");
  const slotsDrawer = el("story-slots-drawer");
  const slotsList = el("story-slots-list");
  const statusDrawer = el("story-status-drawer");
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
            if (isTyping || (state?.busy && streamingText)) {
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

  function renderStoryFeed(liveDelta = "", animateLatest = false) {
    stopTypewriter();
    syncLoading();
    textEl.replaceChildren();
    const turns = Array.isArray(state?.turns) ? state.turns : [];
    let lastScene = "";
    /** @type {HTMLElement | null} */
    let lastBodyEl = null;
    let lastFullText = "";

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
      if (sceneKey !== lastScene) {
        const div = document.createElement("div");
        div.className = "story-scene-divider";
        div.textContent = sceneKey;
        textEl.appendChild(div);
        lastScene = sceneKey;
      }
      const entry = document.createElement("div");
      entry.className = `story-entry ${turn.role}`;
      const who = document.createElement("div");
      who.className = "story-entry-speaker";
      who.textContent = turn.speakerName || (turn.role === "player" ? state.protagonistName : "Narrator");
      const body = document.createElement("div");
      body.className = "story-entry-body";
      const isLatestStory = animateLatest && i === turns.length - 1 && turn.role === "story" && !state?.busy;
      if (isLatestStory) {
        lastBodyEl = body;
        lastFullText = turn.text;
        renderVnText(body, "");
      } else {
        renderVnText(body, turn.text);
      }
      entry.append(who, body);
      textEl.appendChild(entry);
    }
    if (state?.busy && liveDelta) {
      const entry = document.createElement("div");
      entry.className = "story-entry story streaming";
      const who = document.createElement("div");
      who.className = "story-entry-speaker";
      who.textContent = state.speakerName || "Narrator";
      const body = document.createElement("div");
      body.className = "story-entry-body";
      renderVnText(body, closeOpenMarks(liveDelta));
      entry.append(who, body);
      textEl.appendChild(entry);
    }
    textEl.scrollTop = textEl.scrollHeight;

    // Smooth typewriter reveal for newly arrived story turns (click feed to finish immediately)
    if (lastBodyEl && lastFullText) {
      let pos = 0;
      const step = 3;
      isTyping = true;
      const finishNow = () => {
        if (!isTyping) return;
        stopTypewriter();
        renderVnText(lastBodyEl, lastFullText);
        textEl.scrollTop = textEl.scrollHeight;
      };
      textEl.addEventListener("click", finishNow, { once: true });
      typeTimer = window.setInterval(() => {
        pos = Math.min(lastFullText.length, pos + step);
        const shown = lastFullText.slice(0, pos);
        renderVnText(lastBodyEl, pos < lastFullText.length ? closeOpenMarks(shown) : shown);
        textEl.scrollTop = textEl.scrollHeight;
        if (pos >= lastFullText.length) {
          stopTypewriter();
          textEl.removeEventListener("click", finishNow);
        }
      }, 22);
    }
  }

  function showError(msg) {
    errorEl.textContent = msg || "";
    errorEl.hidden = !msg;
  }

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
      startBtn.addEventListener("click", () => {
        showError("");
        inPicker = false;
        picker.hidden = true;
        stage.hidden = false;
        setTextHidden(false);
        hooks.send({ type: "story-start", storyId: item.id, protagonistName: nameInput.value.trim() || item.defaultProtagonistName });
      });
      actions.appendChild(startBtn);

      card.appendChild(actions);
      pickerList.appendChild(card);
    }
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
  }

  function renderStage() {
    if (!state) return;
    hudEl.textContent = `${whenOf(state)} · ${state.timeOfDay} · ${state.locationName}`;
    syncLoading();

    // Background (real image -> location placeholder gradient -> transparent default on bg=none)
    if (state.bgUrl) {
      bgEl.style.backgroundImage = `url("${state.bgUrl}")`;
      bgEl.classList.add("has-bg");
    } else if (state.bgPlaceholder) {
      bgEl.style.backgroundImage = state.bgPlaceholder;
      bgEl.classList.add("has-bg");
    } else {
      bgEl.style.backgroundImage = "";
      bgEl.classList.remove("has-bg");
    }

    // Ending CG replaces sprites on the left stage when an ending key illustration is available
    stopAnimations();
    if (state.ending && state.endingImageUrl) {
      cgImg.src = state.endingImageUrl;
      cgImg.alt = state.ending.title || "Ending illustration";
      cgWrap.hidden = false;
      spritesEl.hidden = true;
    } else {
      cgWrap.hidden = true;
      spritesEl.hidden = false;
      spritesEl.replaceChildren();
      const cast = Array.isArray(state.cast) ? state.cast : [];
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
    inPicker = true;
    picker.hidden = false;
    stage.hidden = true;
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
  });
  el("story-toggle-text").addEventListener("click", () => setTextHidden(!textHidden));
  // With the text away, a tap anywhere on the picture brings it back.
  stage.addEventListener("click", (event) => {
    if (textHidden && event.target !== el("story-toggle-text")) setTextHidden(false);
  });
  el("story-slots-close").addEventListener("click", () => (slotsDrawer.hidden = true));
  el("story-status-close").addEventListener("click", () => (statusDrawer.hidden = true));
  el("story-ending-picker").addEventListener("click", () => {
    closeDrawers();
    stopAnimations();
    stopTypewriter();
    inPicker = true;
    picker.hidden = false;
    stage.hidden = true;
    hooks.send({ type: "story-catalog" });
  });
  el("story-credits-open").addEventListener("click", () => openCredits());
  el("story-credits-close").addEventListener("click", () => (creditsEl.hidden = true));
  el("story-credits-picker").addEventListener("click", () => {
    closeDrawers();
    stopAnimations();
    stopTypewriter();
    inPicker = true;
    picker.hidden = false;
    stage.hidden = true;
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
    hooks.send({ type: "story-send", text });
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
      }
    },
    exit() {
      active = false;
      stopAnimations();
      stopTypewriter();
      shell.hidden = true;
      closeDrawers();
    },
    handleMessage(msg) {
      if (msg.type === "story-catalog") {
        catalog = Array.isArray(msg.stories) ? msg.stories : [];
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
        if (active && state && !inPicker) renderStoryFeed(streamingText);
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
