/**
 * Classic choice-driven Story mode for the static browser demo (no server, no brain).
 * Reads the same `stories/university-town/story.json` manifest as the full app, renders
 * handcrafted beat prose + clickable choices, and persists saves in localStorage.
 */

import { beatArt, beatScript, canCarry, carriedStart, carriedValues, carryOverOf, justArrived, openBranches, paragraphs, whenLabel, takePictures } from "../public/story-rules.js";
import { PACKS_SITE } from "./remote-packs.js";

const DOWNLOAD_URL = "https://rhedak.github.io/anime_ai_companion/download.html";

/**
 * Handcrafted beat prose + speaker + choice labels for the offline demo edition of `university-town`. Another story carries its own, in
 * its beats' `script` and its choices' `label` (`beatScript` in `public/story-rules.js`), which win over these.
 * `{name}` is replaced with the player's chosen protagonist name.
 */
const SCRIPTED_BEATS = {
  day1_station: {
    speaker: "risa",
    emotion: "shy",
    text:
      "*The two-car local train sighs away from Minazuki Station, leaving crisp cedar air and a single ginkgo leaf drifting across the empty plaza.*\n\n" +
      "*A red-haired student stands by the ticket gate, holding a hand-drawn town map with a pencil smudge at the corner.*\n\n" +
      "**Risa:** \"Um... I'm really sorry, {name}. I wrote East Exit on the email, then realized this station only has one exit. I drew this map last night so you wouldn't get lost, and—oh! Look up above the cedar roofs. That bell tower is Minazuki University. It rings at five every evening, and you can hear it all the way down by the river.\"",
    choices: [
      "Tell her the hand-drawn map is warmer than a phone screen and ask her to lead the way.",
      "Thank her politely and say you'd like to head straight up to campus to check in at the lab.",
    ],
  },
  day1_campus: {
    speaker: "franzi",
    emotion: "neutral",
    text:
      "*Golden ginkgo leaves scatter across the stone steps outside the timber-and-glass research wing. Students are already stringing paper banners for Saturday's Autumn Showcase.*\n\n" +
      "*Risa hands over your orientation folder just as a tall woman with glossy black hair steps out of the lab doors, clipboard under one arm and black coffee in hand.*\n\n" +
      "**Franzi:** \"So you are {name}, the mid-year transfer from Tokyo. I am Franzi, the graduate TA running the flagship lab. Our Showcase demo is in three days, and Risa here is busy trying to save her town-archive booth by herself. Tell me: did you transfer to Minazuki for the research, or for the quiet?\"",
    choices: [
      "Offer to walk down to the river with Risa and help photograph the old clockmaker's shop before sunset.",
      "Stay with Franzi to inspect the flagship lab equipment and see what the Showcase demo needs.",
      "Tell them both you'd like to walk around Minazuki Town alone for a bit before dusk.",
    ],
  },
  day1_evening_risa: {
    speaker: "risa",
    emotion: "happy",
    text:
      "*Amber sunlight skims the shallow river water as Risa raises her vintage film camera toward an old wooden clockmaker's shop across the footbridge. Her hesitation vanishes the moment she looks through the viewfinder.*\n\n" +
      "**Risa:** \"Everyone comes to Minazuki for the university's labs and grants, which is wonderful. It's just... this clock shop has been here sixty years, and it closes next spring. The student council is talking about cutting my archive booth from Saturday's Showcase because I'm the only member left. Sorry, I shouldn't dump that on you on your first day.\"",
    choices: [
      "Tell her it's worth saving and offer to help with the photos and booth.",
      "Listen kindly, keep it light, and walk her back toward campus before dark.",
    ],
  },
  day1_evening_franzi: {
    speaker: "franzi",
    emotion: "thinking",
    text:
      "*Tall lab windows glow deep orange over the autumn hills. Franzi sets two mugs of black coffee on the workbench and pulls up a sensor log showing a stubborn calibration drift.*\n\n" +
      "*Her posture stays effortless, though a faint crease sits between her brows, and a small anime keychain peeks half-tucked out of her laptop sleeve.*\n\n" +
      "**Franzi:** \"Nothing dramatic. Just a drift curve that refuses to behave before the fellowship committee arrives on Saturday. I have handled worse at two in the morning. You do not need to stay if you are still unpacking, {name}.\"",
    choices: [
      "Mention she looks exhausted, point out the keychain with a smile, and offer to help as an equal.",
      "Focus strictly on the sensor logs and help run a clean diagnostic before heading out.",
    ],
  },
  day1_evening_town: {
    speaker: "narrator",
    emotion: "neutral",
    text:
      "*Paper lanterns blink on along the riverfront shopping street. A baker spots your canvas bag, assumes you are one of the new researchers from the hill, and presses a warm chestnut bun into your hand.*\n\n" +
      "*Standing on the wooden footbridge, you can hear the five o'clock university bell rolling down through the valley. Minazuki is small enough that everyone notices a new face, and quiet enough to hear yourself think.*",
    choices: ["Head back to the dorms, ready for Day 2."],
  },
  day2_archive: {
    speaker: "risa",
    emotion: "happy",
    text:
      "*Morning sunlight stripes a tiny, cozy clubroom stacked with photo albums and rolled town maps. Risa pours roasted green tea while Franzi sits on a folding chair studying a 1974 watershed map—her shoulders half an inch looser here than in the lab.*\n\n" +
      "**Franzi:** \"Risa's tea is the only quiet corner left on campus before Saturday. Though both of us are out of time: I need a second pair of eyes for lab calibration this afternoon.\"\n\n" +
      "**Risa:** \"Ah—and I was hoping to photograph the hillside overlook and mount prints before the booth review. Please don't feel pressured, {name}, go wherever sounds more useful.\"",
    choices: [
      "Spend the afternoon with Risa photographing the maple hillside and mounting prints.",
      "Spend the afternoon in the flagship lab debugging the demo drift with Franzi.",
      "Stay neutral for now and spend the afternoon sorting out your own transfer seminar notes.",
    ],
  },
  day2_afternoon_risa: {
    speaker: "risa",
    emotion: "shy",
    text:
      "*Crimson maple branches frame the whole valley below: the gleaming research wing on the hill and the quiet tiled roofs along the river. Risa lowers her camera and rests both hands on the wooden rail.*\n\n" +
      "**Risa:** \"I always apologize first because I feel small next to people like Franzi. She came all the way here and runs a whole lab without blinking. Still... this town kept the university alive for seventy years. If I don't keep the archive booth open, nobody else will.\"",
    choices: [
      "Tell her not to apologize for caring, and promise you'll stand behind her booth.",
      "Listen warmly and walk back down the hill with her as dusk settles.",
    ],
  },
  day2_afternoon_franzi: {
    speaker: "franzi",
    emotion: "shy",
    text:
      "*After two hours side by side at the workbench, the calibration curve finally settles flat. Franzi leans back against the table and lets out a quiet, unguarded laugh.*\n\n" +
      "**Franzi:** \"Since you did not treat me like a statue on a pedestal, I will tell you something nobody in this department knows. I did not come to Japan from Germany after my Abitur for grand academic glory. I came because I loved anime, and I wanted to see a real countryside town like the ones on screen. Now everyone expects perfection, and some days it is very tiring to carry alone.\"",
    choices: [
      "Meet her honesty warmly—tell her you like the real person behind the perfectionist facade.",
      "Thank her for trusting you and help pack up the lab notes for Showcase Eve.",
    ],
  },
  day2_afternoon_solo: {
    speaker: "narrator",
    emotion: "neutral",
    text:
      "*You spend a crisp autumn afternoon walking the ginkgo avenue while wooden festival stalls go up along the courtyard. A local carpenter borrows your hand to square a banner frame and tells you half the town turns out for Saturday's Showcase.*\n\n" +
      "*By the time the sky turns copper, you know tomorrow morning's choice is waiting.*",
    choices: ["Walk back to the main noticeboard as evening lanterns light up."],
  },
  day2_eve: {
    speaker: "franzi",
    emotion: "thinking",
    text:
      "*Dusk lanterns glow under the ginkgo trees beside the main noticeboard. Both Risa and Franzi stand quietly in front of the final Showcase timetable.*\n\n" +
      "*The Local Archive booth inspection and the Flagship Lab fellowship demo are scheduled for the exact same morning hour tomorrow.*\n\n" +
      "**Risa:** \"I'll be fine on my own, really...\" *(her fingers tighten around her camera strap.)*\n\n" +
      "**Franzi:** \"You owe neither of us anything, {name}. Choose where you actually want to be tomorrow morning.\"",
    choices: [
      "Stand with Risa tomorrow morning and help save her town-archive booth.",
      "Stand with Franzi tomorrow morning and run the flagship lab demo together.",
      "Choose neither track—attend the Showcase independently and cheer them both on.",
    ],
  },
  day3_risa_showcase: {
    speaker: "risa",
    emotion: "happy",
    text:
      "*Saturday morning hums with festival footsteps. When a skeptical council member asks why a tiny photo club deserves prime floor space next to the engineering labs, Risa takes a steady breath, glances at you, and speaks without a single apology.*\n\n" +
      "*Within an hour, visitors crowd around the 1970s river prints—including the old clockmaker, and even Franzi stopping by with an approving nod. The booth is saved.*\n\n" +
      "**Risa:** \"We actually did it, {name}. Once the afternoon crowd thins out... would you walk down to the river with me?\"",
    choices: ["Walk down to the sunset riverbank with Risa."],
  },
  ending_risa: {
    speaker: "risa",
    emotion: "shy",
    text:
      "*Gold-and-amber sunset light ripples across Minazuki River as the five o'clock university bell drifts down from the hill. Risa holds out a fresh glossy print: the station plaza from your first morning, with a tiny maple leaf caught in the corner.*\n\n" +
      "**Risa:** \"I'm not going to say sorry this time. I'm really glad you transferred here, {name}. If you decide to stay in Minazuki... I want to keep walking this town beside you.\"\n\n" +
      "*For the first time since leaving Tokyo, you realize you are not looking for an exit anymore.*",
    choices: [],
  },
  day3_franzi_showcase: {
    speaker: "franzi",
    emotion: "happy",
    text:
      "*The flagship lab is packed with visiting faculty. Midway through the live demonstration, a sensor spike threatens to derail the readout. Instead of trying to hide it alone, Franzi catches your eye and gives a small, trusting nod.*\n\n" +
      "*You bring the backup calibration online in seconds while she guides the committee through the data without missing a beat. The fellowship is hers.*\n\n" +
      "**Franzi:** \"Skip the faculty reception with me, {name}. I want fresh air and a walk up to the hillside overlook before twilight.\"",
    choices: ["Skip the reception and walk up to the hillside overlook with Franzi."],
  },
  ending_franzi: {
    speaker: "franzi",
    emotion: "shy",
    text:
      "*Violet-and-gold twilight settles over Minazuki Valley, campus lanterns flickering on below the maple ridge. Without her lab coat or clipboard, Franzi laughs softly as she names the exact slice-of-life anime that convinced her to move to Japan after her Abitur.*\n\n" +
      "**Franzi:** \"I spent years trying to prove I belonged here by never needing anyone. Thank you for not letting me stay on that pedestal, {name}. Stay beside me this semester—not as my assistant. Just as yourself.\"",
    choices: [],
  },
  day3_solo_showcase: {
    speaker: "risa",
    emotion: "happy",
    text:
      "*Bright autumn sunlight fills the courtyard as the Showcase gets underway. You split the afternoon on your own footing: helping Risa steady a display board as visitors gather around her town photos, then slipping into the back of the flagship lab in time to see Franzi nail her fellowship Q&A.*\n\n" +
      "*As dusk lanterns sway over the ginkgo avenue, both of them find you by the chestnut stall.*",
    choices: ["Share warm roasted chestnuts under the evening lanterns with both of them."],
  },
  ending_solo: {
    speaker: "franzi",
    emotion: "happy",
    text:
      "*Lanterns sway beneath the golden ginkgo leaves as the Showcase winds down. Risa raises her film camera for one last group shot; Franzi lifts a paper cup of hot apple cider in a quiet toast.*\n\n" +
      "**Franzi:** \"To a transfer student who managed not to get recruited by either of us on his first week.\"\n\n" +
      "**Risa:** \"Just promise you'll still visit the archive room for tea sometimes, {name}!\"\n\n" +
      "*The five o'clock bell echoes across the valley, and Minazuki finally feels like home.*",
    choices: [],
  },
};

/** The button text of a choice: the story's own `label`, the handwritten one for the bundled story, or the intent the brain is given. */
function choiceLabel(manifest, beat, index) {
  const branch = beat.branches[index];
  const own = typeof branch?.label === "string" && branch.label.trim() ? branch.label : null;
  return own || (manifest.id === "university-town" ? SCRIPTED_BEATS[beat.id]?.choices?.[index] : null) || branch?.intent || "";
}

// Stories to download: the packs site's stories.json, and beside it each story's loose files (`stories/<id>/story.json`, its pictures and a
// `files.json` that lists them), because a page cannot fetch the release archive the app downloads. What comes from there is data from another
// server: ids and file names are checked against the same shapes the app accepts, and nothing is fetched from any other address.
const STORY_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const STORY_FILE = /^(?:protagonist\.(?:webp|png|jpg|jpeg)|(backgrounds|endings|scenes)\/([a-z0-9][a-z0-9_-]{0,47})\.(?:webp|png|jpg|jpeg)|sprites\/([a-z0-9][a-z0-9_-]{0,47})\/((?:neutral|happy|shy|surprised|sad|angry|thinking)(?:-blink|-talk[1-3])?)\.(?:webp|png|jpg|jpeg))$/;
const REMOTE_KEY = "demoStoryRemote";
const oneLine = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/**
 * The pictures of a downloaded story, as the demo's assets want them: every address under that story's folder on the site.
 * @param {string} base the story's folder on the site, ending in /
 * @param {unknown} files the names its files.json lists
 */
export function remoteStoryAssets(base, files) {
  /** @type {{ backgrounds: string[], endings: string[], scenes: string[], urls: Record<string, string>, protagonist: string | null, sprites: Record<string, Record<string, string>> }} */
  const out = { backgrounds: [], endings: [], scenes: [], urls: {}, protagonist: null, sprites: {} };
  for (const name of Array.isArray(files) ? files.slice(0, 600) : []) {
    const m = typeof name === "string" ? STORY_FILE.exec(name) : null;
    if (!m) continue;
    const url = new URL(name.split("/").map(encodeURIComponent).join("/"), base).href;
    if (name.startsWith("protagonist.")) out.protagonist ??= url;
    else if (m[1] && !out.urls[`${m[1]}/${m[2]}`]) {
      out[/** @type {"backgrounds" | "endings" | "scenes"} */ (m[1])].push(m[2]);
      out.urls[`${m[1]}/${m[2]}`] = url;
    } else if (m[3]) (out.sprites[m[3]] ??= {})[m[4]] ??= url;
  }
  return out;
}

/**
 * The story a link asks for: `?story=<id>`. Anything that is not the shape of a story id is ignored.
 * @param {string} search `location.search`
 */
export function wantedStoryFromSearch(search) {
  let value = "";
  try {
    value = (new URLSearchParams(search).get("story") ?? "").trim().toLowerCase();
  } catch {}
  return STORY_ID.test(value) ? value : "";
}

function cleanName(raw, fallback = "Ren") {
  const s = String(raw || "").replace(/\s+/g, " ").trim();
  return /^[\p{L}\p{N} .'’_-]{1,24}$/u.test(s) && /[\p{L}\p{N}]/u.test(s) ? s : fallback;
}

function readLocal(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocal(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function removeLocal(key) {
  try {
    localStorage.removeItem(key);
  } catch {}
}

/**
 * Creates an in-browser Story mode controller for `demo/local-socket.js`.
 * `storySite` and `fetchJson` are where stories to download come from (the packs site), and how they are fetched; only on the visitor's request.
 * @param {{ storySite?: string; fetchJson?: (url: string) => Promise<any>; storiesPromise: Promise<any[]>; packsPromise: Promise<Record<string, any>>; storyAssetsPromise?: Promise<{ backgrounds: Record<string, string[]>; endings?: Record<string, string[]>; scenes?: Record<string, string[]>; protagonist: string | null; protagonists?: Record<string, string>; sprites?: Record<string, Record<string, Record<string, string>>> }>; out: (msg: any) => void }} opts
 */
export function createDemoStory({
  storySite = PACKS_SITE,
  fetchJson = (url) => fetch(url, { signal: AbortSignal.timeout(15000) }).then((res) => (res.ok ? res.json() : Promise.reject(new Error(`the site answered ${res.status}`)))),
  storiesPromise,
  packsPromise,
  storyAssetsPromise = Promise.resolve({ backgrounds: {}, endings: {}, scenes: {}, protagonist: null }),
  out,
}) {
  let manifests = [];
  let packs = {};
  /** @type {{ backgrounds: Record<string, string[]>; endings?: Record<string, string[]>; scenes?: Record<string, string[]>; protagonist: string | null; protagonists?: Record<string, string>; sprites?: Record<string, Record<string, Record<string, string>>> }} */
  let storyAssets = { backgrounds: {}, endings: {}, scenes: {}, protagonist: null };
  /** @type {Promise<void> | null} */
  let loaded = null;
  let activeManifest = null;
  let state = null;
  /**
   * The stage before the newest scene, when a choice's `reply` answered it there first: the page shows it until its reader reaches the
   * new scene's heading (paragraph `at`). Only for that turn, and not saved, as in the app.
   * @type {{ turn: object; at: number; stage: any } | null}
   */
  let arrival = null;
  /** The bundled stories' ids: a downloaded story never replaces one. */
  let bundledIds = new Set();
  /** Downloaded stories' picture addresses, by story id. */
  /** @type {Record<string, { urls: Record<string, string>, notice: string }>} */
  const remoteUrls = {};
  /** The last list from the site, by id. */
  /** @type {Record<string, any>} */
  let remoteEntries = {};

  /** Once, however many ask at the same time (a link opens a story while the page asks for the list). */
  function ensureLoaded() {
    return (loaded ??= load());
  }

  async function load() {
    [manifests, packs, storyAssets] = await Promise.all([storiesPromise, packsPromise, storyAssetsPromise]);
    manifests = [...manifests];
    storyAssets = { ...storyAssets, backgrounds: { ...storyAssets.backgrounds }, endings: { ...storyAssets.endings }, scenes: { ...storyAssets.scenes }, protagonists: { ...storyAssets.protagonists }, sprites: { ...storyAssets.sprites } };
    bundledIds = new Set(manifests.map((m) => m.id));
    // Stories downloaded on an earlier visit: kept in this browser, their pictures still on the site.
    for (const id of readLocal(REMOTE_KEY) || []) {
      const kept = typeof id === "string" && STORY_ID.test(id) ? readLocal(`${REMOTE_KEY}:${id}`) : null;
      if (kept?.manifest?.id === id) addRemote(kept.manifest, kept.base, kept.files, kept.notice);
    }
  }

  /** Puts a downloaded story among the playable ones, with its pictures on the site. */
  function addRemote(manifest, base, files, notice = "") {
    if (bundledIds.has(manifest.id)) return;
    const assets = remoteStoryAssets(base, files);
    manifests = [...manifests.filter((m) => m.id !== manifest.id), manifest];
    storyAssets.backgrounds[manifest.id] = assets.backgrounds;
    storyAssets.endings[manifest.id] = assets.endings;
    storyAssets.scenes[manifest.id] = assets.scenes;
    storyAssets.sprites[manifest.id] = assets.sprites;
    if (assets.protagonist) storyAssets.protagonists[manifest.id] = assets.protagonist;
    else delete storyAssets.protagonists[manifest.id];
    remoteUrls[manifest.id] = { urls: assets.urls, notice: oneLine(notice, 500) };
  }

  /** A picture of a story: its own address on the site for a downloaded story, the staged file for a bundled one. */
  function storyPicture(storyId, kind, id) {
    const remote = remoteUrls[storyId];
    if (remote) return remote.urls[`${kind}/${id}`] ?? null;
    return `stories/${encodeURIComponent(storyId)}/${kind}/${encodeURIComponent(id)}.webp`;
  }

  /** The site's story list, as the picker shows it. */
  async function remoteList() {
    const site = new URL(storySite);
    const index = await fetchJson(new URL("stories.json", site).href);
    const list = Array.isArray(index?.stories) ? index.stories.slice(0, 200) : [];
    const kept = readLocal(REMOTE_KEY) || [];
    remoteEntries = {};
    const stories = [];
    for (const e of list) {
      if (!e || typeof e.id !== "string" || !STORY_ID.test(e.id) || remoteEntries[e.id]) continue;
      const version = oneLine(e.version, 20) || "1";
      const here = kept.includes(e.id) ? readLocal(`${REMOTE_KEY}:${e.id}`)?.version ?? null : null;
      const bytes = Number(e.sizes?.filesBytes ?? e.sizes?.archiveBytes) || 0;
      const item = {
        id: e.id,
        title: oneLine(e.title, 120) || e.id,
        subtitle: oneLine(e.subtitle, 160) || undefined,
        blurb: oneLine(e.blurb, 600) || undefined,
        notice: oneLine(e.notice, 400) || undefined,
        credit: oneLine(e.credit, 300) || undefined,
        aiMade: e.aiMade === true,
        version,
        bytes,
        host: site.hostname,
        installed: here,
        blocked: bundledIds.has(e.id),
        update: Boolean(here && here !== version),
        saved: "The demo keeps the story in this browser; its pictures are shown from that site as you play.",
      };
      remoteEntries[e.id] = item;
      stories.push(item);
    }
    return stories;
  }

  async function installRemote(id) {
    const entry = remoteEntries[id];
    if (!entry || entry.blocked) throw new Error("Open the list of stories again.");
    const base = new URL(`stories/${encodeURIComponent(id)}/`, new URL(storySite)).href;
    const [manifest, files] = await Promise.all([fetchJson(new URL("story.json", base).href), fetchJson(new URL("files.json", base).href)]);
    if (!manifest || manifest.id !== id || !Array.isArray(manifest.beats) || !manifest.beats.length || !manifest.protagonist || !Array.isArray(manifest.characters)) {
      throw new Error("The story on the site could not be read.");
    }
    const notice = [entry.notice, entry.aiMade ? "Its pictures were made with an image model." : ""].filter(Boolean).join(" ");
    addRemote(manifest, base, files, notice);
    const ids = (readLocal(REMOTE_KEY) || []).filter((x) => x !== id);
    writeLocal(`${REMOTE_KEY}:${id}`, { version: entry.version, manifest, base, files, notice });
    writeLocal(REMOTE_KEY, [...ids, id]);
  }

  function storageKey(storyId, slot) {
    return `demoStory:${storyId}:${slot}`;
  }

  function listSlots(storyId) {
    const slots = [];
    for (const slot of ["slot-1", "slot-2", "slot-3"]) {
      const saved = readLocal(storageKey(storyId, slot));
      if (!saved) continue;
      slots.push({
        slot,
        label: slot.replace(/^slot-/, "Slot "),
        protagonistName: saved.protagonistName,
        day: saved.day,
        when: whenLabel(saved),
        timeOfDay: saved.timeOfDay,
        locationName: saved.locationName,
        beatId: saved.beatId,
        ending: saved.ending ?? null,
        updatedAt: saved.updatedAt ?? Date.now(),
      });
    }
    return slots;
  }

  /** What the story a continuing one starts from is called: its title when it is here, else what the continuing one calls it. */
  function carryTitle(carry) {
    return manifests.find((x) => x.id === carry.from)?.title ?? (carry.title || carry.from);
  }

  /**
   * The finished games of the story a continuing one starts from, kept in this browser, newest first: the auto-save, the slots and the copy
   * kept of each ending reached, one of each.
   */
  function carrySaves(carry) {
    const keys = ["auto", "slot-1", "slot-2", "slot-3"];
    const base = storageKey(carry.from, "");
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const slot = localStorage.key(i)?.slice(base.length) ?? "";
        if (localStorage.key(i)?.startsWith(base) && slot.startsWith("finished-") && STORY_ID.test(slot)) keys.push(slot);
      }
    } catch {}
    const seen = new Set();
    const out = [];
    for (const key of keys) {
      const saved = readLocal(storageKey(carry.from, key));
      if (!canCarry(carry, saved)) continue;
      const same = `${saved.ending.id}:${saved.updatedAt}`;
      if (seen.has(same)) continue;
      seen.add(same);
      out.push({ key, protagonistName: saved.protagonistName, ending: saved.ending, affection: carriedValues(carry, saved.affection), updatedAt: saved.updatedAt ?? 0 });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt || Number(b.key.startsWith("finished-")) - Number(a.key.startsWith("finished-")));
  }

  function resolveSprite(packName, emotion) {
    const info = packs[packName];
    if (!info) return null;
    const emo = info.emotions?.[emotion] || info.emotions?.neutral;
    return emo?.idle || null;
  }

  function resolveSpriteAnims(packName, emotion) {
    const info = packs[packName];
    if (!info) return { imageUrl: null, blinkUrl: null, talkUrls: [], altUrl: null };
    const emo = info.emotions?.[emotion] || info.emotions?.neutral;
    const neutral = info.emotions?.neutral;
    const altKey = emotion === "thinking" ? "neutral" : "thinking";
    const altEmo = info.emotions?.[altKey];
    return {
      imageUrl: emo?.idle || null,
      blinkUrl: emo?.blink || neutral?.blink || null,
      talkUrls: Array.isArray(emo?.talk) && emo.talk.length ? emo.talk : Array.isArray(neutral?.talk) ? neutral.talk : [],
      altUrl: altEmo?.idle && altEmo.idle !== emo?.idle ? altEmo.idle : null,
    };
  }

  /**
   * A story's own sprites (staged from its sprites/ folder) for one character, with the same fallbacks as the server: the emotion, else
   * neutral; its blink and talking pictures; a thinking glance.
   */
  function storySpriteAnims(storyId, charId, emotion) {
    const stems = storyAssets?.sprites?.[storyId]?.[charId];
    if (!stems) return null;
    const base = stems[emotion] ? emotion : stems.neutral ? "neutral" : null;
    if (!base) return null;
    const talk = [1, 2, 3].map((n) => stems[`${base}-talk${n}`]).filter(Boolean);
    const neutralTalk = [1, 2, 3].map((n) => stems[`neutral-talk${n}`]).filter(Boolean);
    const alt = emotion === "thinking" ? "neutral" : "thinking";
    return {
      imageUrl: stems[base],
      blinkUrl: stems[`${base}-blink`] || stems["neutral-blink"] || null,
      talkUrls: talk.length ? talk : neutralTalk,
      altUrl: alt !== base && stems[alt] ? stems[alt] : null,
    };
  }

  function buildBeatTurn(manifest, beat, protagonistName, state) {
    const script = beatScript(beat, state) ?? (manifest.id === "university-town" ? SCRIPTED_BEATS[beat.id] : undefined);
    const speaker = script?.speaker ?? beat.cast[0]?.id ?? "narrator";
    const emotion = script?.emotion ?? beat.cast[0]?.emotion ?? "neutral";
    const char = manifest.characters.find((c) => c.id === speaker);
    const speakerName = char ? char.name : speaker === "protagonist" ? protagonistName : "Narrator";
    const { text, marks } = takePictures((script?.text ?? beat.summary).replaceAll("{name}", protagonistName));
    const loc = manifest.locations[beat.locationId] ?? { name: beat.locationId };
    return {
      role: "story",
      speaker,
      speakerName,
      emotion,
      text,
      ...(marks.length ? { art: marks } : {}),
      beatId: beat.id,
      day: beat.day,
      when: whenLabel(beat),
      timeOfDay: beat.timeOfDay,
      locationName: loc.name,
      timestamp: Date.now(),
    };
  }

  /** Who stands on the stage of a game `s`, with their pictures. */
  function castView(s) {
    return (s.cast || []).map((m) => {
      const char = activeManifest.characters.find((c) => c.id === m.id);
      const anim =
        (m.look ? storySpriteAnims(activeManifest.id, m.look, m.emotion) : null) ??
        storySpriteAnims(activeManifest.id, m.id, m.emotion) ??
        (char ? resolveSpriteAnims(char.pack, m.emotion) : { imageUrl: null, blinkUrl: null, talkUrls: [], altUrl: null });
      return {
        id: m.id,
        name: char?.name ?? m.id,
        slot: m.slot,
        emotion: m.emotion,
        speaking: s.speaker === m.id,
        ...anim,
      };
    });
  }

  /** The background of a place: its picture, else its placeholder gradient. */
  function backdrop(locationId) {
    const loc = activeManifest.locations[locationId] ?? { name: locationId };
    const bgs = storyAssets?.backgrounds?.[activeManifest.id] || [];
    const bgUrl = loc.bg && bgs.includes(loc.bg) ? storyPicture(activeManifest.id, "backgrounds", loc.bg) : null;
    return { loc, bgUrl, bgPlaceholder: bgUrl ? null : (loc.placeholderGradient ?? null) };
  }

  function toClientState() {
    if (!activeManifest || !state) return null;
    const beat = activeManifest.beats.find((b) => b.id === state.beatId) ?? activeManifest.beats[0];
    // Only the choices whose condition holds, each keeping its place in the story's list (that index is what the page sends back).
    const open = openBranches(beat, state);
    const choices = (beat.branches || []).flatMap((br, idx) => (open.includes(br) ? [{ index: idx, label: choiceLabel(activeManifest, beat, idx) }] : []));
    const cast = castView(state);
    const lead = activeManifest.characters?.[0];
    const iconImageUrl = lead ? (storySpriteAnims(activeManifest.id, lead.id, "neutral")?.imageUrl ?? resolveSprite(lead.pack, "neutral")) : null;
    const { loc, bgUrl } = backdrop(beat.locationId);
    const prev = arrival && arrival.turn === state.turns[state.turns.length - 1] ? arrival : null;
    const before = prev
      ? (() => {
          const { loc: was, bgUrl: wasBg, bgPlaceholder } = backdrop(prev.stage.locationId);
          const s = prev.stage;
          return { at: prev.at, day: s.day, when: whenLabel(s), timeOfDay: s.timeOfDay, locationName: was.name, bgUrl: wasBg, bgPlaceholder, cast: castView(s) };
        })()
      : null;
    const ends = storyAssets?.endings?.[activeManifest.id] || [];
    const endingImageUrl =
      state.ending && ends.includes(state.ending.id) ? storyPicture(activeManifest.id, "endings", state.ending.id) : null;
    const artId = beatArt(beat, state);
    const sceneUrl = (id) => (id && (storyAssets?.scenes?.[activeManifest.id] || []).includes(id) ? storyPicture(activeManifest.id, "scenes", id) : null);
    const sceneImageUrl = sceneUrl(artId);
    // Which paragraphs of the newest scene have a picture: the marks in its text, or else the beat's own on the last one (-1).
    const marks = state.turns.findLast((turn) => turn.role === "story")?.art ?? (artId ? [{ at: -1, id: artId }] : []);
    const sceneShots = justArrived(state.turns, state.beatId)
      ? marks.flatMap((mark) => (sceneUrl(mark.id) ? [{ at: mark.at, url: sceneUrl(mark.id) }] : []))
      : [];
    return {
      storyId: activeManifest.id,
      title: activeManifest.title,
      subtitle: activeManifest.subtitle,
      protagonistName: state.protagonistName,
      castNames: (activeManifest.characters ?? []).map((c) => c.name),
      speechPitch: Object.fromEntries((activeManifest.characters ?? []).map((c) => [c.name, Number(c.speechPitch) || 1])),
      settingLine: [activeManifest.setting?.town, activeManifest.setting?.university].filter(Boolean).join(" & "),
      protagonistImageUrl:
        storyAssets?.protagonists?.[activeManifest.id] ||
        resolveSprite(activeManifest.protagonist.pack, "neutral") ||
        (storyAssets?.protagonists ? null : storyAssets?.protagonist) ||
        null,
      iconImageUrl,
      beatId: state.beatId,
      day: state.day,
      when: whenLabel(state),
      timeOfDay: state.timeOfDay,
      locationName: loc.name,
      bgUrl,
      bgPlaceholder: bgUrl ? null : (loc.placeholderGradient ?? null),
      cast,
      speaker: state.speaker,
      speakerName: state.speakerName,
      emotion: state.emotion,
      affection: { ...state.affection },
      affectionLabel: activeManifest.affectionLabel || "Affection",
      flags: [...state.flags],
      improvTurns: 0,
      maxImprovTurns: activeManifest.maxImprovTurns,
      divergenceScore: 0,
      divergenceThreshold: activeManifest.divergenceThreshold,
      workModeHandoff: false,
      suggestWorkMode: false,
      ending: state.ending,
      endingImageUrl,
      sceneImageUrl,
      sceneShots,
      ...(before ? { before } : {}),
      turns: state.turns,
      busy: false,
      slots: listSlots(activeManifest.id),
      choices,
      demoMode: true,
      demoDownloadUrl: DOWNLOAD_URL,
      // A downloaded story's own notice: a link goes straight in, past the card that shows it, so the story's text starts with it.
      notice: remoteUrls[activeManifest.id]?.notice ?? "",
    };
  }

  function getCatalog() {
    return manifests.map((m) => {
      const auto = readLocal(storageKey(m.id, "auto"));
      return {
        id: m.id,
        title: m.title,
        subtitle: m.subtitle,
        blurb: m.blurb,
        defaultProtagonistName: m.protagonist.defaultName,
        fixedProtagonistName: m.protagonist.fixedName === true,
        protagonistPack: m.protagonist.pack,
        characters: m.characters.map((c) => ({ id: c.id, name: c.name, pack: c.pack, role: c.role })),
        source: "bundled",
        hasAutoSave: Boolean(auto),
        autoSaveSummary: auto
          ? {
              slot: "auto",
              label: "Auto-save",
              protagonistName: auto.protagonistName,
              day: auto.day,
              when: whenLabel(auto),
              timeOfDay: auto.timeOfDay,
              locationName: auto.locationName,
              beatId: auto.beatId,
              ending: auto.ending ?? null,
              updatedAt: auto.updatedAt ?? Date.now(),
            }
          : null,
        slots: listSlots(m.id),
        coverBg: null,
        ...carryItem(m),
      };
    });
  }

  /** The question a new game of a continuing story asks, as the catalog gives it. */
  function carryItem(m) {
    const carry = carryOverOf(m);
    if (!carry) return {};
    return {
      carryOver: {
        fromTitle: carryTitle(carry),
        freshLabel: carry.fresh.label,
        freshEnding: carry.fresh.endingTitle || carry.fresh.ending,
        freshAffection: { ...carry.fresh.affection },
        saves: carrySaves(carry),
      },
    };
  }

  function emitCatalog() {
    out({ type: "story-catalog", stories: getCatalog() });
  }

  function emitState() {
    const view = toClientState();
    if (view) out({ type: "story-state", state: view });
  }

  /**
   * Moves the game to `beatId`. A choice's `reply` (the paragraph that answers it where it was made) goes first, then the new scene's
   * heading, as a brain's reply that moves on does in the app; `stage` is the game as it stood there, shown until the reader gets past it.
   */
  function enterBeat(manifest, prevState, beatId, reply = "", stage = null) {
    const beat = manifest.beats.find((b) => b.id === beatId) ?? manifest.beats[0];
    const loc = manifest.locations[beat.locationId] ?? { name: beat.locationId };
    let turn = buildBeatTurn(manifest, beat, prevState.protagonistName, prevState);
    const answer = paragraphs(reply.replaceAll("{name}", prevState.protagonistName));
    arrival = null;
    if (answer.length) {
      const heading = `[scene ${`${whenLabel(beat)} · ${beat.timeOfDay} · ${loc.name}`.replace(/[\[\]\n]/g, " ")}]`;
      const shift = answer.length + 1;
      turn = {
        ...turn,
        // One name stands over the whole entry, and it starts with the answer, which is not the new scene's speaker's line: an answer
        // that is spoken names who says it in its own words.
        speakerName: "Narrator",
        text: [...answer, heading, ...paragraphs(turn.text)].join("\n\n"),
        // The scene's pictures keep their paragraphs; one on its last paragraph (-1) stays there.
        ...(turn.art ? { art: turn.art.map((m) => (m.at >= 0 ? { ...m, at: m.at + shift } : m)) } : {}),
      };
      if (stage) arrival = { turn, at: answer.length, stage };
    }
    const cast = beat.cast.map((m) => ({
      ...m,
      emotion: m.id === turn.speaker ? turn.emotion : m.emotion,
    }));
    const next = {
      ...prevState,
      beatId: beat.id,
      day: beat.day,
      when: whenLabel(beat),
      timeOfDay: beat.timeOfDay,
      locationId: beat.locationId,
      locationName: loc.name,
      cast,
      speaker: turn.speaker,
      speakerName: turn.speakerName,
      emotion: turn.emotion,
      ending: beat.ending ?? null,
      turns: [...prevState.turns, turn],
      updatedAt: Date.now(),
    };
    writeLocal(storageKey(manifest.id, "auto"), next);
    // A copy of the game at each ending reached, which a new game does not overwrite: a story that continues this one starts from it.
    if (next.ending && !prevState.ending && STORY_ID.test(`finished-${next.ending.id}`)) writeLocal(storageKey(manifest.id, `finished-${next.ending.id}`), next);
    return next;
  }

  /**
   * A new game of a story, from its first beat. A story that continues another starts fresh, or from the earlier story's save `carry`;
   * false when that save cannot start it.
   */
  function startStory(m, name, carry) {
    const from = carryOverOf(m);
    let start = null;
    if (from) {
      const saved = typeof carry === "string" && carry !== "fresh" && STORY_ID.test(carry) ? readLocal(storageKey(from.from, carry)) : null;
      if (saved && !canCarry(from, saved)) return false;
      if (carry && carry !== "fresh" && !saved) return false;
      start = carriedStart(from, m.characters.map((c) => c.id), saved, carryTitle(from));
    }
    activeManifest = m;
    const affection = {};
    for (const c of m.characters) affection[c.id] = 0;
    const base = {
      storyId: m.id,
      protagonistName: m.protagonist.fixedName === true ? cleanName(m.protagonist.defaultName) : cleanName(name, m.protagonist.defaultName),
      beatId: m.startBeat,
      day: 1,
      timeOfDay: "Morning",
      locationId: "",
      locationName: "",
      cast: [],
      speaker: "narrator",
      speakerName: "Narrator",
      emotion: "neutral",
      affection: start ? start.affection : affection,
      flags: start ? start.flags : [],
      ...(start ? { carried: start.carried } : {}),
      ending: null,
      turns: [],
      updatedAt: Date.now(),
    };
    state = enterBeat(m, base, m.startBeat);
    return true;
  }

  function resumeStory(m, saved) {
    activeManifest = m;
    state = saved;
    arrival = null;
    writeLocal(storageKey(m.id, "auto"), state);
  }

  /**
   * What a link (`?story=<id>`) does. Following it is the visitor's yes: a story on the packs site is fetched at once (again when the site has a
   * newer version), and they are put straight into it, where they left off or, after an ending or the first time, at the start.
   * @param {string} id
   * @param {(state: { phase: "download", name: string, host: string }) => void} [onProgress] called when something has to be fetched
   * @returns {Promise<string | null>} null, or why it could not be opened
   */
  async function openFromLink(id, onProgress = () => {}) {
    await ensureLoaded();
    let problem = "";
    if (!bundledIds.has(id)) {
      try {
        const entry = (await remoteList()).find((e) => e.id === id);
        if (entry && (!entry.installed || entry.update)) {
          onProgress({ phase: "download", name: entry.title, host: entry.host });
          await installRemote(id);
        }
      } catch (err) {
        // A copy from an earlier visit is still played.
        problem = `The story in the link could not be downloaded from ${new URL(storySite).hostname}: ${err instanceof Error ? err.message : "unknown error"}`;
      }
    }
    const m = manifests.find((x) => x.id === id);
    if (!m) return problem || `There is no story called "${id}" for this link to open.`;
    const saved = readLocal(storageKey(id, "auto"));
    const carry = carryOverOf(m);
    if (saved && !saved.ending) resumeStory(m, saved);
    else if (carry && carrySaves(carry).length) {
      // A finished game of the story it continues is here: the visitor chooses, on the story's card, whether to carry it over.
      out({ type: "story-catalog", stories: getCatalog(), ask: id });
      return null;
    } else startStory(m);
    out({ type: "story-state", state: toClientState(), open: true });
    emitCatalog();
    return null;
  }

  return {
    openFromLink,
    async handle(msg) {
      if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("story-")) return false;
      await ensureLoaded();

      if (msg.type === "story-remote") {
        try {
          out({ type: "story-remote", stories: await remoteList() });
        } catch {
          out({ type: "story-remote", stories: [], error: `The list of stories could not be loaded from ${new URL(storySite).hostname}.` });
        }
        return true;
      }

      if (msg.type === "story-install" && typeof msg.storyId === "string") {
        const id = msg.storyId;
        try {
          out({ type: "story-install-progress", id, phase: "download" });
          await installRemote(id);
          out({ type: "story-install-progress", id, phase: "done" });
          emitCatalog();
          remoteEntries[id] = { ...remoteEntries[id], installed: remoteEntries[id].version, update: false };
          out({ type: "story-remote", stories: Object.values(remoteEntries) });
        } catch (err) {
          out({ type: "story-install-progress", id, phase: "error", message: `The story could not be downloaded: ${err instanceof Error ? err.message : "unknown error"}` });
        }
        return true;
      }

      if (msg.type === "story-catalog") {
        emitCatalog();
        if (activeManifest && state) emitState();
        return true;
      }

      if (msg.type === "story-start" && typeof msg.storyId === "string") {
        const m = manifests.find((x) => x.id === msg.storyId);
        if (!m) {
          out({ type: "story-error", message: `Story "${msg.storyId}" is not available in the demo.` });
          return true;
        }
        if (!startStory(m, msg.protagonistName, msg.carry)) {
          out({ type: "story-error", message: "That saved game cannot start this story: it was not found, or it did not reach an ending this story continues from." });
          return true;
        }
        emitState();
        emitCatalog();
        return true;
      }

      if (msg.type === "story-resume" && typeof msg.storyId === "string") {
        const m = manifests.find((x) => x.id === msg.storyId);
        const slot = typeof msg.slot === "string" && msg.slot ? msg.slot : "auto";
        const saved = m ? readLocal(storageKey(m.id, slot)) : null;
        if (!m || !saved) {
          out({ type: "story-error", message: "That saved game could not be found." });
          return true;
        }
        resumeStory(m, saved);
        emitState();
        return true;
      }

      if (msg.type === "story-choose" && typeof msg.index === "number") {
        if (!activeManifest || !state) return true;
        const beat = activeManifest.beats.find((b) => b.id === state.beatId);
        const branch = beat?.branches?.[msg.index];
        // A closed choice cannot be taken, even by a page that still shows it.
        if (!beat || !branch || !openBranches(beat, state).includes(branch)) return true;
        const chosenText = choiceLabel(activeManifest, beat, msg.index);
        const loc = activeManifest.locations[beat.locationId] ?? { name: beat.locationId };
        const nextAffection = { ...state.affection };
        if (branch.affection) {
          for (const [k, v] of Object.entries(branch.affection)) {
            if (typeof v === "number") nextAffection[k] = (nextAffection[k] ?? 0) + v;
          }
        }
        const nextFlags = [...state.flags];
        if (Array.isArray(branch.setFlags)) {
          for (const f of branch.setFlags) if (!nextFlags.includes(f)) nextFlags.push(f);
        }
        const withChoice = {
          ...state,
          affection: nextAffection,
          flags: nextFlags,
          turns: [
            ...state.turns,
            {
              role: "player",
              speaker: "protagonist",
              speakerName: state.protagonistName,
              emotion: "neutral",
              text: chosenText,
              beatId: beat.id,
              day: beat.day,
              when: whenLabel(beat),
              timeOfDay: beat.timeOfDay,
              locationName: loc.name,
              timestamp: Date.now(),
            },
          ],
        };
        // The demo's answer to the choice, written in the story (`reply`), before the scene it leads to.
        const reply = typeof branch.reply === "string" ? branch.reply : "";
        state = enterBeat(activeManifest, withChoice, branch.nextBeat, reply, withChoice);
        emitState();
        emitCatalog();
        return true;
      }

      if (msg.type === "story-save" && typeof msg.slot === "string") {
        if (!activeManifest || !state || !/^slot-[1-3]$/.test(msg.slot)) return true;
        writeLocal(storageKey(activeManifest.id, msg.slot), state);
        emitState();
        emitCatalog();
        return true;
      }

      if (msg.type === "story-delete-save" && typeof msg.storyId === "string" && typeof msg.slot === "string") {
        if (/^slot-[1-3]$/.test(msg.slot)) {
          removeLocal(storageKey(msg.storyId, msg.slot));
          emitState();
          emitCatalog();
        }
        return true;
      }

      return true;
    },
  };
}
