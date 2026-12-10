// Runs before public/app.js and hands it a socket that lives in this page instead of a WebSocket to a server, and adds the demo's
// suggested prompts above the message box.
import { loadRenderer } from "./render-bridge.js";
import { createLocalSocket } from "./local-socket.js";
import { GREETING, reply } from "../public/script.js";
import { createModel } from "./model.js";
import { createOllamaModel } from "./ollama.js";
import { createModelSwitch } from "./model-switch.js";
import { createModelDialog } from "./model-dialog.js";
import { PACKS_SITE, remotePacksFrom, wantedFromSearch } from "./remote-packs.js";
import { wantedStoryFromSearch } from "./story-demo.js";

/** A phone-sized window: the page stacks her over the chat there, and the chat gets little height. */
const phone = () => matchMedia("(max-width: 800px)").matches;
const remembered = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const remember = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};
/** Her look and pack from the visitor's last visit in this browser, or null (nothing saved, or storage is blocked). */
function savedLook() {
  try {
    const raw = remembered("demoLook");
    const saved = raw ? JSON.parse(raw) : null;
    return saved && typeof saved === "object" ? saved : null;
  } catch {
    return null;
  }
}
// On a phone she starts behind the chat, which then has the whole screen (the page's own "behind the chat" view, which app.js reads from
// here when it starts). A choice the visitor has made with that button is kept.
if (phone() && remembered("stageView") === null) remember("stageView", "behind");

// No top-level await: app.js must find `anaicoSocket` when it starts, so the emotions are fetched in the background.
const emotions = fetch("emotions.json").then((res) => res.json());
// The picture packs the demo offers (written by stage.mjs); none if the list is missing, and the demo is the same without them.
const packs = fetch("packs.json").then((res) => (res.ok ? res.json() : {})).catch(() => ({}));
// Who each of those packs' characters is, so the gallery can group outfits (written by stage.mjs).
const characters = fetch("characters.json").then((res) => (res.ok ? res.json() : {})).catch(() => ({}));
// Bundled Story mode manifests for the choice-driven demo edition (written by stage.mjs).
const stories = fetch("stories.json")
  .then((res) => (res.ok ? res.json() : []))
  .then((ids) =>
    Promise.all(
      (Array.isArray(ids) ? ids : []).map((id) =>
        fetch(`stories/${encodeURIComponent(id)}/story.json`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ),
    ),
  )
  .then((list) => list.filter(Boolean))
  .catch(() => []);
const storyAssets = fetch("story-assets.json")
  .then((res) => (res.ok ? res.json() : { backgrounds: {}, protagonist: null }))
  .catch(() => ({ backgrounds: {}, protagonist: null }));
// The packs the packs repository's own site offers (the same GitHub Pages host family as this page): listed in the gallery, and fetched only when
// the visitor says yes to the question the page asks. None if the list cannot be reached; the demo is the same without them.
const remote = fetch(`${PACKS_SITE}index.json`, { signal: AbortSignal.timeout(8000) })
  .then((res) => (res.ok ? res.json() : {}))
  .then((index) => remotePacksFrom(index))
  .catch(() => ({}));
/** The pack or character the link names (`?pack=…`), or "". */
const want = wantedFromSearch(location.search);
/** The story the link names (`?story=…`), or "". */
const wantStory = wantedStoryFromSearch(location.search);
/** Fetches a picture so the browser has it before the pack is shown. */
const preload = (url) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = resolve;
    image.onerror = () => reject(new Error("the picture could not be loaded"));
    image.src = url;
  });

// The small in-browser model: nothing of it is loaded or fetched until the visitor opens the dialog and says yes.
const smallModel = createModel();
// Ollama on the visitor's own computer: tried only when the visitor presses its button in the same dialog.
const ollama = createOllamaModel();
const model = createModelSwitch(smallModel, ollama);
const OLLAMA = "https://rhedak.github.io/anime_ai_companion/brains.html#ollama";
const DOWNLOAD = "https://rhedak.github.io/anime_ai_companion/download.html";
const modelDialog = createModelDialog({
  model: smallModel,
  ollama,
  onOllamaOn: (name) => {
    smallModel.setEnabled(false); // one at a time
    showChips(packed);
    socket?.announce(
      `[emotion:happy] [gesture:wave] Now I'm talking through ${name} on your own computer, so I can chat properly. Changing my looks works as before: just ask. ` +
        `This is only a taste, though: the full app gives me a coding agent with tools, memory and picture packs. [Download it](${DOWNLOAD}).`,
    );
  },
  onOllamaOff: () => {
    showChips(packed);
    socket?.announce("[emotion:neutral] Okay, Ollama is off. I'm back to my script.");
  },
  onReady: () => {
    ollama.setEnabled(false); // one at a time
    showChips(packed);
    socket?.announce(
      "[emotion:happy] [gesture:wave] The small model is loaded, so now I can chat. I'm small, though: expect simple, sometimes silly answers. " +
        `For a proper chat, run a model on your own computer instead, for example with [Ollama](${OLLAMA}). Changing my looks works as before: just ask.`,
    );
  },
  onOff: () => {
    showChips(packed);
    socket?.announce("[emotion:neutral] Okay, the small model is off. I'm back to my script.");
  },
  onRemoved: () => {
    showChips(packed);
    socket?.announce("[emotion:neutral] The small model's files are removed from this browser, and it is off.");
  },
});
/**
 * While a link is being followed, a loading screen covers what it will replace: "Loading…", then the name, how much has arrived when that is
 * known, and the server it comes from.
 * @param {Element | null} where what to cover, or null for no screen
 * @param {(host: string) => string} from the line that says where it comes from
 * @param {string} [kind] one more class for the screen
 */
function loadingScreen(where, from, kind = "") {
  if (!where) return { update() {}, hide() {} };
  const box = document.createElement("div");
  box.className = `demo-link-loading ${kind}`.trim();
  box.setAttribute("role", "status");
  const title = Object.assign(document.createElement("p"), { className: "demo-link-title", textContent: "Loading…" });
  const bar = document.createElement("progress");
  const note = Object.assign(document.createElement("p"), { className: "demo-link-note", hidden: true });
  box.append(title, bar, note);
  where.append(box);
  const hide = () => {
    if (!box.isConnected) return;
    box.classList.add("gone");
    setTimeout(() => box.remove(), 400); // after the first picture is on screen and the fade
  };
  return {
    /** @param {{ phase: string, name?: string, host?: string, received?: number, total?: number }} state */
    update(state) {
      if (state.phase !== "download") return hide();
      title.textContent = `Loading ${state.name}…`;
      if (state.total) {
        bar.max = state.total;
        bar.value = state.received ?? 0;
        bar.title = `${state.received ?? 0} of ${state.total} pictures`;
      }
      note.textContent = from(state.host || "the packs site");
      note.hidden = false;
    },
    hide,
  };
}
// `?pack=…` covers her, so the drawn avatar does not flash up before the pack. The screen goes when she is shown, or when the link turns out to
// name a pack that is here, nothing known (she is drawn, as without the link), or a pack that could not be fetched (the chat says why).
const linkLoading = loadingScreen(want ? document.querySelector(".stage") : null, (host) => `Her pictures come from ${host}, which sees your IP address.`);
// `?story=…` covers the whole page, which becomes the story.
const storyLoading = loadingScreen(wantStory ? document.body : null, (host) => `It comes from ${host}, which sees your IP address.`, "whole-page");

/** @type {ReturnType<typeof createLocalSocket> | null} */
let socket = null;
let packed = false;
/** The drawing code is still loading: the idea buttons are held until it has. */
let loading = true;

/** @type {any} */ (window).anaicoSocket = () => {
  // The renderer starts a moment after the socket exists, so its first progress line has somewhere to go.
  socket = createLocalSocket({
    renderer: Promise.resolve().then(() => loadRenderer({ onStatus: (text) => socket.notice(text) })),
    emotions,
    reply,
    greeting: GREETING,
    packs,
    characters,
    remote,
    stories,
    storyAssets,
    preload,
    want,
    onLinkPack: (state) => linkLoading.update(state),
    wantStory,
    onLinkStory: (state) => storyLoading.update(state),
    onPack: (name) => showChips(name !== null),
    model,
    restore: savedLook(),
    onSave: (saved) => remember("demoLook", saved ? JSON.stringify(saved) : ""),
  });
  // The buttons wait for her: a click before the drawing code is loaded is accepted and then nothing happens for a long while.
  void socket.ready.then(() => {
    loading = false;
    showChips(packed);
    linkLoading.hide(); // whatever the link named has been shown, asked about or ignored by now
  });
  return socket;
};

// The notice at the top: the whole of it, or one short line, since it takes height from the chat. On a phone it starts short.
(() => {
  const banner = document.querySelector(".demo-banner");
  const toggle = banner?.querySelector(".demo-banner-toggle");
  if (!banner || !toggle) return;
  const saved = remembered("demoBannerCollapsed");
  const set = (collapsed) => {
    banner.classList.toggle("collapsed", collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.textContent = collapsed ? "▾" : "▴";
    const label = collapsed ? "Show the whole notice" : "Hide most of this notice";
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("title", label);
  };
  set(saved === null ? phone() : saved === "1");
  toggle.addEventListener("click", () => {
    const collapsed = !banner.classList.contains("collapsed");
    set(collapsed);
    remember("demoBannerCollapsed", collapsed ? "1" : "0");
  });
})();

/** Things worth trying, as buttons. Each is sent exactly as if it had been typed. */
const CHIPS = [
  "Make your hair mint green",
  "Blue eyes and a witch hat",
  "Put on glasses and a red coat",
  "Become Linnea",
  "Be shy",
  "Wave at me",
  { label: "Show all her expressions", text: "/show" },
  { label: "Try the picture pack", text: "/frames risa-dress" },
  "Show me work mode",
  "What can you do?",
  { label: () => (model.ready() ? "Model: on" : "Chat with a model…"), action: () => modelDialog.open() },
];

/** The same while she is a set of pictures: nothing that would redraw her, and the way back. */
const PACK_CHIPS = [
  "Be shy",
  "Be sad",
  "Wave at me",
  "Cheer for me",
  { label: "Show all her expressions", text: "/show" },
  "Show me work mode",
  "What can you do?",
  { label: "Back to the drawn avatar", text: "/frames off" },
  { label: () => (model.ready() ? "Model: on" : "Chat with a model…"), action: () => modelDialog.open() },
];

/** The suggested prompts can be folded away, which gives the chat the room. */
let chipsCollapsed = remembered("demoChipsCollapsed") === "1";

/** @param {boolean} isPacked she is a set of pictures just now */
function showChips(isPacked) {
  packed = isPacked;
  const form = document.getElementById("form");
  const input = /** @type {HTMLTextAreaElement | null} */ (document.getElementById("input"));
  if (!form || !input) return;
  let bar = document.getElementById("demo-chips");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "demo-chips";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "chips-toggle";
    toggle.setAttribute("aria-controls", "demo-chips-list");
    toggle.addEventListener("click", () => {
      chipsCollapsed = !chipsCollapsed;
      remember("demoChipsCollapsed", chipsCollapsed ? "1" : "0");
      applyChipsState();
    });
    const list = document.createElement("div");
    list.id = "demo-chips-list";
    list.className = "chips-list";
    list.setAttribute("aria-label", "Things to try");
    bar.append(toggle, list);
    form.before(bar);
  }
  const list = /** @type {HTMLElement} */ (document.getElementById("demo-chips-list"));
  list.replaceChildren();
  for (const chip of isPacked ? PACK_CHIPS : CHIPS) {
    const { label, text, action } = typeof chip === "string" ? { label: chip, text: chip, action: null } : { text: "", action: null, ...chip };
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = typeof label === "function" ? label() : label;
    if (loading && !action) {
      button.disabled = true;
      button.title = "She is still loading";
    }
    button.addEventListener("click", () => {
      if (action) return action();
      // While she is still answering, the send button is the stop button: leave her alone until she is done.
      if (document.getElementById("send")?.classList.contains("stop")) return;
      // A command is answered without the visitor's message in the log, so a button for one says what it was.
      if (text.startsWith("/")) socket?.echo(button.textContent ?? text);
      input.value = text;
      input.dispatchEvent(new Event("input"));
      /** @type {HTMLFormElement} */ (form).requestSubmit();
    });
    list.append(button);
  }
  applyChipsState();
}

function applyChipsState() {
  const bar = document.getElementById("demo-chips");
  const toggle = bar?.querySelector(".chips-toggle");
  if (!bar || !toggle) return;
  bar.classList.toggle("collapsed", chipsCollapsed);
  toggle.setAttribute("aria-expanded", String(!chipsCollapsed));
  toggle.textContent = chipsCollapsed ? "Ideas ▾" : "Ideas ▴";
  const label = chipsCollapsed ? "Show the things to try" : "Hide the things to try";
  toggle.setAttribute("aria-label", label);
  toggle.setAttribute("title", label);
}
showChips(false);
