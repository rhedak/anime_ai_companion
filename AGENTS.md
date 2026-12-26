# Notes for agents

A local anime companion. The browser talks to a Node server; a provider is the brain
(Claude Code, Grok Build (previously Cursor), or Ollama); a worker thread running the creator's TypeScript draws her. The README is the short product
description (the full documentation is the site, `site/`); this file is what an agent needs beyond it. Find which of these the user wants:

- **Run it** (use the app): the first section.
- **Customise it** (their own persona, looks, colours, drawing): the second.
- **Change the app** (edit `src/` or `public/`, send a fix back): the third, and its constraints.

## Run it

You need Node 22.18+ and one brain: Claude Code (`claude` installed and signed in),
Grok Build (`cursor-agent`, previously Cursor), opencode, or Ollama. It runs on the user's own machine with their own login.

Clone both repos **side by side** (the drawing code is a separate repo), the creator at the release this version pins
(`creator.ref` in `package.json`; its `main` may be ahead, and a test keeps these commands in step with the pin):

```bash
git clone --branch v0.7.2 https://github.com/rhedak/anime-character-creator.git
git clone https://github.com/rhedak/anime_ai_companion.git
cd anime_ai_companion
npm install
npm start        # http://127.0.0.1:3737
```

No Python is needed: the creator's TypeScript draws her inside the server. `npm install` refuses an older Node (`engine-strict`);
`nvm install 22 && nvm use 22` fixes that. (Python is only for the optional picture-pack tools in `python/`, which `docs/frame-packs.md` describes.)

- `npm link` puts the `anaico` command on the PATH. `anaico` starts in work mode for the folder it is run
  from and opens the browser; `anaico --chat`, `--daemon`, `--status`, `--stop`, `--restart`, `--doctor` are on the documentation site (`site/pages/getting-started.md`).
- The server listens on `127.0.0.1` only. `PORT` changes the port; `COMPANION_PROVIDER` is
  `claude`, `cursor`, `opencode` or `ollama` (also switchable in the page). The getting-started page of the site (`site/pages/getting-started.md`) has the full table. With `ollama` and no
  `OLLAMA_MODEL`, the first installed model is used (in memory only, never saved as the user's choice). Use a model of about 3B or
  bigger: a 0.5B one chats but does not write her `[emotion:…]` and `[avatar …]` tags.
- Everything personal is in `data/` (settings, chat log, her current look, `custom.css`) and `workspace/`.
  Both are git-ignored and belong to the user: do not delete or reset them without asking.
- If the creator is not found next to this repo, the app clones a pinned copy into `~/.anaico/creator/`.
  Point `CREATOR_SRC` at the creator's `ts/src` folder to use another one (before the creator's TypeScript, `src` held its Python package).

When it does not start: run `anaico --doctor` (or `node bin/anaico.js --doctor`; it only looks and says what is missing, and warns when the creator checkout is not at the pinned release), or check that `CREATOR_SRC` (if set) is the creator's `ts/src` folder with a `render.ts` in it,
that `claude` (or `cursor-agent`) is on the PATH and signed in, and that the port is free. In daemon mode the
log is `data/server.log`.

## Customise it

Keep the user's changes where updates do not overwrite them, and tell them when a change needs a restart. `/restart` in the page does that (not from a phone): the page reconnects, the conversation stays, and phone access and permissions go back to a fresh start. For Claude, an existing conversation still keeps its old persona until `/clear`.

| To change | Edit | Takes effect |
| --- | --- | --- |
| Her personality and voice | `persona.md` (chat; the default), `data/persona.md` (the user's own, wins over everything), `persona-work.md` (work-mode rules); a character's `voice:` line sits between them (`src/persona.ts`) | restart the server; for Claude also start a new conversation (`/clear`), because an existing one keeps the prompt it began with |
| Her name | click it, or `/rename Hana`; the reset beside it (or `/rename reset`) unsets it (`nameSet` in settings) so she goes by the character's name while a pack of a character is on (`herName` in `src/server.ts`) | at once |
| A ready-made character | `/card import <file.png\|.json>` (a V1, V2 or V3 character card); `/card export`, `/card reset` | a new conversation (`/clear`) |
| What she remembers about the user | `data/memory.md` (she proposes notes in chat and you keep or decline them; `/memory`, `/memory ask\|auto\|off`) | with her next message |
| Her look | ask her in chat, or `COMPANION_PRESET` for the starting character. Every starting character is drawn in the creator's soft finish (`finish=soft`; `finish=flat` and `highlight_strength` are hers and yours to change) | at once |
| Her expressions | `emotions.json` (a character's head cut can tune one emotion over it: `CUT_FACES` in `public/frames.js`, today the two adult cuts' happy) | restart the server |
| Pictures instead of the drawn avatar | a folder `data/frames/<name>/` (the file names say what each picture is; `docs/frame-packs.md`), then `/frames <name>` or Looks → Packs… | at once |
| An activity she can do with a looping animation | pictures `activity-<name>-N` (and `-talk-N`) in the outfit's folder `data/frames/<pack>/`, optionally `activity: <name> = <outfit>` in `data/frames/characters/<id>.txt` (`docs/frame-packs.md`, "Activities") | `/frames <pack>`, at once |
| The interface | `data/custom.css` (variables in `public/theme.css`) | reload the page |
| Models, pre-approved tools | `data/settings.json`, `COMPANION_MODEL`, `COMPANION_WORK_MODEL` | restart the server |
| How the body is drawn: shapes, hairstyles, outfits, presets | the **creator repo**, not this one | restart the server (the renderer runs as long as it does) |

- `persona.md` carries the tag protocol (`[emotion:…]`, `[gesture:…]`, `[avatar …]`, `[image …]`, and chat narration lines) that drives
 her face. Keep it, and keep its emotion list in step with `emotions.json`.
- To change drawing, work in the creator checkout next to this repo (or wherever `CREATOR_SRC` points). Do not
  install it: the renderer imports it by path, so edits are picked up on the next server start, and an
  installed copy would only be a second source of truth. This repo's `package.json` pins a creator tag, and a
  checkout of the creator's `main` may be ahead of it. If the user forks, point that pin at their fork.
- The creator has its own tests and tooling; they are separate from this repo's checks.
- A change to behaviour (`src/`, `public/`) is the next section. It is fine, but the safety rules below
  still hold for a personal fork.

## Change the app

### How it is built

- Node runs the TypeScript directly. There is no build step for the app (only the browser demo's staging compiles, below). `npm start` is `node bin/serve.js` (after the Node check), which runs `src/server.ts` and starts it again when the page's `/restart` asks;
  the `anaico` command is `src/cli.ts`, which starts (or reuses) that server and opens the browser.
- `src/providers/types.ts` is the brain interface. A new brain implements `Provider` and nothing
  in the page should need to know how that process speaks.
- Her face, voice, and the chat log are driven by plain-text tags in the reply
  (`[emotion:…]`, `[gesture:…]`, `[avatar …]`, `[outfit …]` (another outfit of her picture pack's character; `wearOutfit` in `src/server.ts`), `[image …]`, `[play end]`). The server strips them. A short scene (`/play`, `src/scenes.ts`) is chat only and memory only: its note rides on each message until she ends it, `/play end`, `/clear`, or a switch to work mode. `/play` from work mode switches to chat and then starts. `/play` lists them. `/play key` is The spare key. `/play room` is an improvised locked room (five steps, one hint, three red herrings and one trap, unless the command names other counts): the page says to wait and shows her thinking while she writes the whole story once in an invisible `[play plan …]` tag, which the page strips the same way as `[play end]`. Each object of the current step is its own narration sentence, the correct choices share a thread she explains when the last step is done or the user stops with `/play end`, and a trap or being asked to choose starts that room over from step one. In chat, a line wrapped in asterisks (`*she moves a step closer*`) is its own italic bubble on the page (`public/narration.js`); work mode leaves it as emphasis. Keep that
  protocol provider-agnostic.
- **The work-mode offer** (`workRequest` in `src/intent.ts`, `answerWork` in `src/turn-service.ts`, `work-offer` / `work-reply`): a typed chat message that clearly asks for tools (browser, files, commands) is held until the user picks switch, send in chat, or don't send. It is the app reading the words, not the brain, so it works with small models; only orders and polite requests count, keep it that narrow. A queued message and the app's own messages are not asked about.
- **Story mode** (`stories/<id>/story.json`, `data/stories/<id>/story.json`, `src/story.ts`, `src/story-service.ts`, `public/story.js`): a 3rd top-bar tab (`Chat | Work | Story`) running a dynamic visual novel driven by an isolated brain conversation in `chat` mode (tools disabled, works with all 5 brains, never touches `data/memory.md` or Chat transcript). Scenarios live in `stories/` (bundled, starting with `university-town`: *Autumn at Minazuki*, a 3-day arc with Risa and Franzi) and `data/stories/` (user/agent-created), with optional `backgrounds/` (served via `/story-bg/:storyId/:bgId`, falling back to location placeholder gradients or transparent default on `bg=none`). Hidden `[story …]` tags advance beats, clamp affection deltas (`-2..+2`), track bounded improv turns, and suggest switching to Work mode in `data/stories/` on far divergence (unless the story sets `workModeHandoff: false`). The brain only proposes a move: `applyStoryUpdate` accepts a beat only when it is an open choice of the current beat (`requires` conditions on flags and affection, `openBranches`) or an open `anytimeEndings` entry, applies the choice's own affection and flags itself (`choice=N`), and ignores a brain's flag that a condition tests unless the story lists it under `flags`; an ending comes only with its beat. A line sent while paragraphs of the scene are still unread carries `cutIn`: the reply cannot move the story (`send` drops the tag's move), and the page starts at the paragraph the player was on. A reply that moves on has `[scene]` where the new scene starts; `splitScene` keeps a heading there and the page holds the old stage (`state.before`) until its reader reaches it. The brain is asked to write the tag as the first line of a reply (a small model forgets it after a long scene, and without it the story does not move), and the turn context carries the `direction` of every scene the reply may open, because the reply that makes a move is the one that writes the new scene. A story can keep its own sprites in `sprites/<character>/<emotion>.webp` (`/story-sprite/…`, preferred over the character's picture pack), so a story's characters (children, in a fan story) never become companion looks. A scene's `cast` entry can name a `look`, another folder under `sprites/` for that outfit, which falls back to the character's own. The newest scene is shown a paragraph at a time (`public/story.js`; Next, or Auto, which types at the reading speed and moves on a second later). A beat can have its own picture (`art`, a file in `scenes/`, with `variants` by condition; `beatArt` in `public/story-rules.js`), and the view's `sceneShots` says which paragraphs have one; the page fades between it and the sprites. With a brain it is the last paragraph of the reply that opens the scene and no reply to the player; in a written-out script, `[picture name]` at the start of a paragraph (`takePictures`) (served on `/story-scene/…`; a release older than this refuses a story download that has `scenes/`). Saves live in `data/story-saves/<storyId>/` (`auto.json` + manual slots). A `story.json` is untrusted input (`normalizeStory` gives defaults and drops what makes no sense), the prompt and the credits take the cast from it and never name the bundled one, and a brain's events count only for the request that is current: Stop closes the Story provider. `stories/` ships with the installer (`app/scripts/stage.mjs`), and the demo stages only what is in it, never `data/`. Stories that cannot ship (fan stories) are downloads (`src/story-install.ts`, `src/story-archive.ts`, `src/story-index.ts`; `stories.json` on the packs site, `COMPANION_STORY_INDEX`): the list is fetched only when the picker's *Show stories to download…* is pressed, an archive only after a question with its size and host, and it is checked (size, sha256, only a story's own file names, a readable story.json, a NOTICE.md) before it is renamed into `data/stories/<id>/`; a folder without the installer's `.story-install.json` is never replaced. The packs repository builds them with `src/story-archive-cli.ts`; the demo reads the loose copy beside the list (`stories/<id>/files.json`), because a page cannot fetch a release asset. The demo (`demo/story-demo.js`) plays a story by clicking, with no brain: a beat's `script` (with `variants` by condition and `also` lines added by condition), a choice's `label` and its `reply` (the paragraph that answers it before the next scene's heading, with the old stage held as in the app) are its text, and the conditions come from `public/story-rules.js`, which the server imports too, so both open the same choices. A story can continue another (`carryOver`: `carryOverOf`, `carriedStart` in `public/story-rules.js`, shared with the demo): a new game asks whether to start fresh or from a save of the earlier story that reached one of its endings, and that save's flags (prefixed), numbers and recap lines come over (`state.carried`, "Before this story" in the system prompt); every ending reached is also kept as `finished-<ending>`, which is not a slot. User documentation: `site/pages/story-mode.md`.
- **The browser demo** (`demo/`, `demo/README.md`, step 3 of `docs/plan.md`) is the real page running with no server: a stand-in for the
  server (`demo/local-socket.js`) answers the messages the page sends, the character is drawn in the visitor's browser by the creator's TypeScript
  compiled to JavaScript (about half a megabyte) with the app's own `src/render-ops.ts` (`demo/render-bridge.js`), and what she says comes from a small rule-based reader (`demo/script.js`) or, only if the
  visitor opts in, a small model in the browser (`demo/model*.js`). `public/app.js` takes its socket from `window.anaicoSocket` when
  something has set it; that one line is the only change the page needs. `node demo/stage.mjs` builds the static folder; `npm run demo`
  serves it on 8765; `npm run site:preview` builds the docs site with the demo in it at `demo/` (what the pages workflow publishes) and
  serves it on 8766.
- **Character voices** (`VOICES` in `public/script.js`): the scripted reader (the demo, and the app's basic mode) speaks in a character's own voice while that character's pack is on (keyed by look.txt's `character:` id), and the demo's small model is told her persona. Plain voice for everyone else. Keep every line honest about what the script can do and keep its emotion tag.
- `public/frames.js`, `public/tags.js` and `public/demo.js` are shared by the server and the demo (the server imports
  them from `src/avatar.ts`, `src/avatar-tags.ts`, `src/demo.ts`), so both ask for the same frames and read the same tags and show-off list.
  Do not copy them. The request handling (schema, base, patch, frames) is `src/render-ops.ts` for the server, run in a worker thread by
  `src/render-worker.ts` (`AvatarService` cuts it off after 15 s and starts another), which gets the creator from `src/creator-load.ts` (imports by
  path, Node only). `src/render-ops.ts` itself imports nothing from Node, because the demo compiles it for the browser (`tsconfig.demo.json`,
  checked by `npm run typecheck`, which has no Node types) and builds its `Creator` from modules imported by URL (`creatorFromModules`). `python/render_ops.py` is the Python original
  and is not run by the app or the demo any more: it is only the reference that `scripts/gen-render-ops-fixtures.py` runs to make the oracle
  `test/render-ops.test.ts` checks the TypeScript against (`test/fixtures/render-ops.json`; regenerating it is the one job that still needs Python
  3.13 and the creator's Python package, and the one reason `python/render_ops.py` stays, frozen; the other Python is the optional picture-pack
  tools). Nothing in `src/` may import from `demo/`. The demo's own files are plain JavaScript that is copied as they are (no bundler); the one
  build step is `demo/stage.mjs` compiling the renderer with `tsc` (`js/` and `creator/js/` in the staged folder). Its URLs are relative so it works
  under a sub-folder (`/demo/`): keep it so in `public/` too (`pack-thumb/<name>`).
- **The script has first say in the demo.** A request about her look (hair, eyes, an outfit, "that colour") is answered by the reader, never
  by the model, which only gets what the reader cannot answer. A tag for her look written by the model is applied to nothing.
- **Picture packs** (`src/frame-pack.ts`, `public/avatar.js`, `docs/frame-packs.md`): the file names are the manifest. Besides
  `<emotion>[-blink|-talkN]` a pack can have `<gesture>-<n>` pictures (`wave-1.webp`, `cheer-2.webp`) that alternate while she makes that
  gesture. `python/finish_pack.py` turns an image tool's edits into a consistent pack, with only the face (or, for a pose, only the arm)
  changed; its docstring and the docs say how. Packs that ship are in `packs/`: `risa-dress` (an original character, MIT, made with an image
  model), and `franzi-dress` (an original character, made with AI): one outfit per original character,
  so each works offline. Everything in this repository is MIT (keep it so: other people's characters, Crypton's Miku and the unofficial Draconia fan art, stay in the sister repository `anime_ai_companion-packs`, preview pictures included, and are downloaded on request (see Pack archives); only their text descriptions in `packs/characters/` are here). Ship lossless WebP, except for the pictures of an activity: a long loop (more than eight pictures, played at twelve a second) is lossy q90 with lossless alpha, because lossless would be about 11 MB for one loop. Keep the lossless masters in the packs repository's `ref/` folder.
- **Activities** (`[activity swimming]` / `[activity end]`, `setActivity` in `src/server.ts`, `activity-<name>[-talk]-N` pictures in `src/frame-pack.ts` and `public/avatar.js`): any activity works in chat, and the ones a pack has loop pictures for (and the `activity: <name> = <outfit>` lines of a character file, for outfits not on this computer) are listed to her so she prefers them; starting one puts her into its outfit unless the same reply names another. While she is drawn, a character file with `activity:` lines for the drawn preset (`drawnActivityNote`, `offerPackForActivity`) makes the page ask whether to switch to that outfit's pack; drawn-body animations are out of scope. A small model that answers a clear request in words and writes no tag does not leave the user with nothing: for Ollama and opencode only (`TAG_SKIPPING_BRAINS`), `carryOutRequest` in `src/turn-service.ts` applies the look change the built-in reader understands, or starts or stops an activity she has (`src/intent.ts`, explicit invitations and orders only), once, in chat mode, never when her reply refuses, says what she wrote herself, or the message is a question; the page gets a notice and she is told on her next message (`docs/missing-tag-plan.md`). The state is memory only (a restart or `/clear` ends it), the tag is chat mode only, and the stop button (`activity-end`) is allowed from a phone because it only ends. The talking set is a patch of the loop frame with the same number in the archive.
- **The saved drawn look** (`data/avatar.json`, `src/avatar.ts`) is a whole character, so a creator update that redraws its preset changed nothing on screen. The file also keeps the hash of the preset it came from (`baseHash`) and whether the look is still exactly that preset (`pristine`): at start an untouched look is redrawn from the creator's new preset (`refreshed`, said once), a look the user changed is left alone, and a look saved before this was tracked asks once with a card (`look-refresh-offer`; Keep is remembered, Reload can be undone). A failed comparison never costs the saved look.
- **The pack studio** (`src/studio-service.ts`, `src/studio/`, `public/studio.js`, `docs/pack-studio.md`): `/studio on` lets the user make a picture pack of their own on this computer with an image model **they run** (a loopback HTTP backend; `python/pack_studio/server.py` is a reference, not bundled: no Python and no weights ship with the app). Off at every start, refused from a phone (`remote`), one job at a time, nothing drawn before a card that names the backend, the model and the folder and says the user is responsible for what they generate; the brain has no part in it. The runner (`src/studio/runner.ts`, `build.ts`) runs in a worker thread, so stopping it is `terminate()`; the cut-out (`cutout.ts`) is TypeScript (known-background matting on a key colour that nothing of the figure has) and ships in the app. A job's files stay in `data/studio/<id>/` and it can be carried on after a restart. A finished pack is written to `data/frames/<name>` only when the user says so, never over an existing folder. One exception, for one picture drawn again (`frameAcceptHere`, `src/pack-edits.ts`): with no new name the picture is changed in the pack itself, after the user's yes on the review. A pack that comes with the app (`packs/`) is copied to `data/frames/<name>` first and the copy wins; the first picture of each changed name is kept in the pack (`.original/`) with a note (`.local-edits.json`), so it can be put back, and so an update of an installed pack from the list says which pictures it would replace and keeps them as a pack `<id>-mine` (`src/pack-install.ts`). A name makes a new pack as before. The brain only ever proposes: `[studio outfit=… name=… look=… source=…]` fills the form, `[studio redraw=…]` offers a button, both checked against this computer (`propose`), chat mode only, nothing started (with the studio off the page asks whether to turn it on, `studio-ask`; the yes is the opt-in and a phone cannot give it); it is told how once per conversation (`note()`, `src/studio/skill.md`) and given the check report after a review. The image backend's address is a setting (`studioBackend`, plain http on this computer, or the name `xai`); no key is ever saved. `xai`, `gemini` and `openai` are the paid web backends (`paidBackend`, one adapter each, `src/studio/backend.ts`; docs/pack-studio.md): the key is only `XAI_API_KEY`, `GEMINI_API_KEY` or `OPENAI_API_KEY` from the environment, never written, shown or sent anywhere but `api.x.ai`; the warning that it is paid comes before anything is drawn; every call is counted from the service's own cost field against a per-pack limit (`studioBudgetUsd`, `/studio budget`); a phone gets no studio output at all (`broadcast` skips remote sockets). Pixels decoded by `sharp` must be copied (`raster.ts` does), because a view onto its buffer gets overwritten.
- **The user's own image server** (`src/studio/local-server.ts`, the panel's *Start my own image server*, `/studio python`, `/studio server`): the app runs `<python> <script> --port <n> --device <d>` of two whole paths the user typed, as a child process with no shell, only after a card that shows the command and what it reads, only for a loopback address, only from this computer, never at launch or by the brain, with the app's environment minus every variable ending in KEY, TOKEN, SECRET or PASSWORD. Memory only; it stops with Stop, the studio turning off, or the service closing. Tests run a real stand-in (`process.execPath` as the Python); nothing starts a real model.
- **The handover prompt** (`src/studio/handover.ts`, `/studio handover`, the panel's *Hand over to an AI agent…*): text the user copies into any AI agent of their choice, linking the agent guide on the site (`site/pages/agent-guide.md`). It works with the studio off, from this computer only, and the app sends nothing anywhere; keep it that way, and keep the guide in step with the file names in `docs/frame-packs.md`.
- **The browser backend** (`src/studio/chrome-backend.ts`, `/studio backend grok-web`, docs/pack-studio.md) draws on grok.com/imagine with the user's own Chrome: for each picture it starts its own `claude -p --chrome` with one built-in tool (`Read`, allowed for its own job folder only) and the extension's tools allowed, from a fixed task. **This is the one deliberate exception to "each browser action comes through the approval card"**: the user approves once, on the studio's card, which says what it uses (Claude's and the site's allowance), how slow it is, that the user stays at the computer, that automating a site may break its terms, and that the process may use their Chrome until the pack is done. It is opt-in at every start like the studio, refused from a phone, never started by the brain, and nothing outside the studio may use it.
- **The by-hand maker** (`src/studio/assisted.ts`, `/studio backend assisted`, the page's `.studio-assist` box in `public/studio.js`): the one image maker that needs no brain, no site and no key, so it is the route for Grok Build (previously Cursor), opencode and Ollama (a script-driven Chrome was tried and dropped, docs/pack-studio.md). For each picture it writes `assist/<n>-in.png` and `<n>-prompt.txt` into the job's folder, tells the service (`onAssist`: an `assist` event from the worker, or a direct call for one picture), and polls for `<n>-out.<png|jpg|webp>`. The page shows the picture and the words and takes the result by drop, paste or file (`studio-assist-result`, a picture under the same 5 MB cap as attachments, decoded and re-encoded as PNG by the service before it is written; a bad file is said at once and the same request stays open). The hand-over is a folder, not a message, so it works the same in the studio's worker thread and in the main thread. No approval card is needed for one picture (nothing is sent anywhere); a pack's card says what it asks of the user. It has no time limit, so every wait must be stoppable: `studio-cancel` aborts a single picture (`frameAbort`) and stops a job, and both clear the request. `maxTries` is 1 (a person is not asked to redo a picture by itself; the review flags it). Refused from a phone like all studio messages.
- **Pack archives** (`src/pack-archive.ts`, `src/pack-index.ts`, `src/pack-install.ts`, `docs/pack-archives.md`): a build tool turns a folder of lossless WebP
  frames into a patch archive (rest and pose frames stored whole, blink and talk frames as a lossless crop of the pixels that changed) and
  restores a folder `readPack` already understands. `packs/index.schema.json` is the download index (`id`, name, version, frame count, sizes,
  sha256, https URL of a GitHub Release asset, thumbnail). `packs/thumbs/<id>.webp` is a 200 px preview (`npm run pack-thumbs`; publish the pack in the sister repository first, because `scripts/check-published-packs.mjs` in CI and `check.sh` fails on a preview whose pack the live index does not list); the gallery
  shows it even when the pack is not installed. The installer fetches the index (`COMPANION_PACK_INDEX`, or a placeholder GitHub Pages URL
  until the sister repo is published), checks size and sha256, and renames a restored folder into `data/frames/<id>/`. Packs already on disk
  are not replaced. Nothing is downloaded until the page has asked and the user said yes: the question (`pack-offer`, `askPackDownload` in `public/app.js`) gives the size and the host,
  and a pack named by `/frames` that is not on disk only raises that question. Each character's default outfit (the `default:` line of `characters/<id>.txt`) is the one that stays bundled; the other outfits can be download-only. `sharp` is a runtime dependency because restoring a pack decodes WebP.
- **Other public repositories** of the owner (the Draconia gallery and webcomic, the creator, the packs, small tools) are listed with what to say about them in `docs/other-projects.md`. Draconia's voice points to her gallery and webcomic (`elsewhere` in `VOICES`, `public/script.js`; her `packs/characters/draconia.txt`); keep both in step with that file.
- `../anime-character-creator` is a dependency, not a fork. Drawing changes belong in that repo.
- `data/` and `workspace/` (except `workspace/.gitkeep`) are the user's machine. Do not commit
  them, and do not put API keys, sessions, or account details in the repo.

### Safety

The server can run an agent that edits files and runs commands. These are not optional:

- Listen on `127.0.0.1` only. Reject WebSocket connections from other origins. The one exception is the
  user's own `--lan` flag (`src/lan.ts`), or the yes to the question `/phone` asks (`setLan` in `src/server.ts`, which moves
  the listener to `0.0.0.0` without a restart): off at every start, never a default, never an env var or a saved
  setting. The yes counts only from a socket on this computer and only while `/phone`'s question is open (`lanAsked`); a phone
  can neither turn it on nor off. Behind it, every non-loopback request and WebSocket needs the cookie of a phone that was allowed
  on this computer (or, with `--lan` only and for one more release, the old shared token) and an allowed `Host` and `Origin`. A phone
  is allowed by a pairing (`src/phone-pairing.ts`, `src/phone-devices.ts`, `src/phone-service.ts`, `docs/phone-security-plan.md`): the link
  `/phone` shows carries a code that works once and expires in two minutes, the phone shows four digits, and a card on a page on **this computer**
  (`phone-pair`, answered by `phone-pair-answer`, ignored from a phone) says Allow; the phone then gets a credential of its own
  (`data/phone-devices.json` keeps only its SHA-256, owner-only), good for 90 days from its last use, removed by `/phone revoke`. Only
  `/pair`, `/pair.js`, `/pair/start` and `/pair/status` are open before that, and they hand out nothing without the code and the yes. Such a socket (`remoteSockets`) may not run `!command`, `/restart`,
  turn on `/setup`, `/skills` or `/chrome`, or open the system folder dialog (`pick-folder` runs on this computer). It may **ask** for Accept edits, Auto,
  Run everything and `/memory auto` (`remoteGate` in `src/server.ts`, `src/remote-ask.ts`): a card on a page on **this computer** (`remote-ask`, answered by
  `remote-ask-answer`, ignored from a phone) says Allow, Deny or (for Accept edits and Auto only, `REMEMBERABLE` in `src/phone-devices.ts`) Always for this phone: an Allow does the one thing as if it had been typed there, an Always also keeps `allow` on that phone's record so it is not asked again for that mode (the mode itself is still memory only, and revoking the phone ends the grant); Run everything and `/memory auto` ask every time; a
  question ends on Deny, after two minutes, or with the phone's socket, at most three wait, and with no page open on the computer the phone is told so. It
  may set the work folder by a typed path (`/work <path>` or the folder field);
  `checkProjectDir` still refuses the home folder and `/`. Any new message type that does one of the
  forbidden things must check `remote` too, and loopback must keep working unchanged (a local proxy would
  otherwise be a way in).
- The origin check keeps websites out, not other programs on the machine (a local process can forge `Origin`), and
  there is no stronger boundary on loopback: do not describe it as one. `COMPANION_NO_SHELL=1` turns off `!command`.
- `/claude-login` (`src/claude-login.ts`) only runs the user's own `claude auth login` and `claude auth status`; it never reads or stores credentials, and it is refused from a phone. Auth errors from `claude` are rewritten to point at it (`describeAuthError`).
- Work mode shows the exact command or file change and waits, unless the user has chosen a
  looser mode. Do not add a skip-permissions flag, and do not make a loose mode the default.
- Permission mode is memory only. Every server start comes back to Ask.
- Home and `/` are refused as a project folder.
- A folder's own hooks, settings, and MCP servers stay unloaded unless the user opts in (`/setup on`, hidden under Advanced in the workbar), and
  that opt-in is off at every start. Do not write hooks into their project or their home config.
  `/skills` (user-level `~/.claude/skills`, saved in `settings.json`, on by default, tucked under Advanced)
  loads only the user's own settings source (`--setting-sources user`) with hooks switched off
  (`--settings {"disableAllHooks":true}`). A folder's own skills still need `/setup on`, because a skill's
  frontmatter can pre-approve tools.
  `/chrome on` is off at every start, refused from a phone, work mode only, tucked under Advanced: it passes
  Claude Code's own `--chrome` so the Claude in Chrome extension can drive the user's browser. It does not load
  any other MCP server. `--strict-mcp-config` stays unless `/setup` is on. Each browser action still comes through
  the approval card. The extension must already be installed and signed into the same account.
- A character card is text from a stranger that ends up in her prompt (`src/card.ts`). Strip markup and our
  own tags, cap lengths, show a preview and ask before it applies. Importing and resetting are not available
  from a phone. Name, description, personality, scenario and example lines are always used; ignore `extensions`.
  Her greeting, the lorebook and the author's own instructions (`system_prompt`, post-history instructions) are
  separate opt-ins at import, and the risk is said once there, not on every use. The orders are off by default,
  apply in chat and work mode once chosen (the strong warning at import says so; the user owns that risk, and every
  tool call still needs approval), sit before the style notes, and must never move after or replace the expression
  protocol. Lorebook entries travel as notes on the user's message, never in the
  system prompt (it is cached), once per conversation with a cap. The expression protocol is never replaced by a
  card, and with no card the prompt is unchanged.
- Her own persona (`data/persona.md`, `src/persona.ts`, `src/persona-service.ts`) is text that outlives the conversation and sits in her system prompt, so the `[persona …]` tag is
  held to a stricter version of the notes' rules: she only proposes, on the user's request; the page shows the whole text and nothing is written before Keep; chat mode only; Keep, reset and edit are refused from a
  phone; one proposal at a time; the file it replaces is kept as `persona.md.bak`. Only the voice part is replaceable: `choosePersona` always ends with the shipped expression protocol, whatever a user file, a card or a
  pack says. The tiers are custom (card, `data/persona.md`, an edited `persona.md`), then a pack character's `voice:` line, then the default.
- Her notes about the user (`data/memory.md`, `src/memory.ts`) are delivered as data through
  `notesForModel`, never in the system prompt. She may save a note (`[remember …]`) only in chat mode: in
  work mode a file or page she reads could talk her into writing something that outlives the conversation.
  Keep it a single append-only file the user can see, edit and clear. A note is a proposal: by default (`memorySaving: "ask"`, in
  `data/settings.json`) the page shows a card and nothing is written until the user keeps it. `auto` saves it with an Undo and
  `off` ignores it; `/memory auto` is refused from a phone, like any loosening.
- The desktop shell's update notice (`app/update-check.cjs`) is the one request the shell makes on its own: off until the user says yes in a dialog that names
  GitHub, notify only (never download or run anything), once a day at most. Keep it that way; installing updates would need signing first. The picture-pack list
  is the one other request made without the user opening something: `backgroundPackCheck` (`src/server.ts`) needs the same yes plus a separate yes to the pack
  list (`packs` in `updates.json`, read through `packUpdateChecksOn` in `src/update-setting.ts`; no file, no checks), says in its dialog that `rhedak.github.io` is
  contacted, looks at most once a day, and only says what it found. A pack is replaced only after the user answers the update card (version, size and host), by the same checked
  install as a first download, and only a pack the installer itself put there (it has a `.pack-install.json` marker) is ever offered an update.
- Speech input is the one place audio leaves the machine (the browser's recognition sends it to the browser
  maker). It stays opt-in, asks first and says who receives it, listens one phrase at a time, and never
  sends the text by itself.
- The demo's optional small model is opt-in and says who is contacted before it does anything: nothing is fetched until the visitor
  presses the button in its dialog, which names the hosts (Hugging Face for the model, jsDelivr for the library, GitHub for its compiled
  code), the size, that those hosts see the IP address, and that it is small and a model on the visitor's own computer is the way to a proper
  chat. It runs in the browser; nothing the visitor types is sent anywhere. It can be turned off and removed. Keep the library at an exact
  version. Tests use a fake model: nothing starts a real one.
- Avatar values are validated per field. The page sanitises SVG. Do not inject HTML from the model.

### Brains

**Claude Code** (`src/providers/claude-code.ts`) is a long-lived `claude -p` process. Tool
approval is `--permission-prompt-tool stdio`. The stream format is not a stable API; pin it
with fixtures in `test/`, the way `claude-stream.ts` does. `--setting-sources ""` unless setup
is opted in.

- Claude Code records the system prompt with the conversation and reuses it on every resume. That
  keeps the prompt cache warm; a cold cache re-sends the whole conversation at full price. So the
  persona text does not change a running conversation: tell her about later changes (work mode, a
  look picked from the menu, a rename) through `notesForModel`, which rides on the next user
  message. Do not put volatile state into a launch flag.
- `--autocompact` caps the context at 200k tokens (`COMPANION_AUTOCOMPACT` changes it). Keep a cap:
  the model window is 1M, and every restart or idle hour makes the next message pay for all of it.
- `server.ts` holds a message back with a card when the cache has gone cold on a big conversation
  (`src/cache-guard.ts`). Do not send around it.

**Grok Build (previously Cursor)** (`src/providers/cursor.ts`) is `cursor-agent acp`, the Agent Client Protocol on
stdin/stdout. Spawn `cursor-agent`. A command named `agent` is not necessarily that binary.

- The headless SDK (`@cursor/sdk`) runs tools with no approval callback. Do not use it for work mode.
- `session/request_permission` blocks until the client answers `allow-once`, `allow-always`, or
  `reject-once`. Those are the existing card buttons. No answer means the tool does not run.
- Chat is ACP mode `ask` (read-only). Plan is `plan`. Anything else in work mode is `agent`.
- **The CLI's own `approvalMode` decides whether it asks at all.** With `"approvalMode": "unrestricted"` in `~/.cursor/cli-config.json` cursor-agent never sends `session/request_permission` (measured with
  2026.10.14: an Ask-mode edit changed the file with no card), so the app's Ask would be a lie. `cursorApprovalMode()` (`src/providers/cursor-acp.ts`) reads that file (never writes it). When Grok Build (previously Cursor) is the brain and that file says `"unrestricted"`, the app starts in Run everything and says so (`CURSOR_EVERYTHING_NOTICE`); it is still memory only, so the next start is Ask again unless the file still says unrestricted. `notReady` in `src/server.ts` still refuses to send in work mode + Ask while it says "unrestricted". ACP has no mode that asks every time to switch to.
- **Run Everything** is `cursor-agent --force`, work mode only, chosen in the menu, not saved.
  `--auto-review` is not honoured by ACP, so Auto and Accept edits stay Claude-only. Do not
  pretend they work for Grok Build (previously Cursor).
- ACP `session/new` has no system-prompt field. The persona is prepended to the user message.
- Model ids come from that session's catalog. Do not hardcode Composer or Grok ids; they change.
- Tests must not need a Grok Build (previously Cursor) login or a live agent. Fake the ACP process, as `test/cursor-acp.test.ts` does.

**opencode** (`src/providers/opencode.ts`) is `opencode acp`, the same Agent Client Protocol
Grok Build (previously Cursor) speaks, so `server.ts` shares the session, model and resume plumbing between both
(`acpBrain`, `resumeAcp`). Spawn `opencode`; `--pure` keeps external plugins out of the run, but
opencode 2.x (`@opencode/cli`) removed that flag and its ACP command exits 1 on "Unrecognized
flag: --pure", so the version is read once (`opencode --version`) and the flag is only passed
where it still exists (`opencodeArgs`/`opencodeSupportsPure` in `src/providers/opencode-acp.ts`).
A command named `agent` is not necessarily that binary.

- opencode's own permission defaults are permissive, so every start is given an isolated config
  (`opencodeConfig()` in `src/providers/opencode-acp.ts`, sent as `OPENCODE_CONFIG_CONTENT`): Ask
  everywhere, the pre-approved reads allowed, and chat mode asks for every tool and is told to refuse
  (a blanket deny made opencode's free "Big Pickle" model answer that its free tier works only inside
  opencode, so chat mode is `ask` with the refusal on the provider side). Keep the isolation
  env (`OPENCODE_DISABLE_PROJECT_CONFIG=1`) that leaves the project's config, plugins and MCP
  servers unloaded.
- With no model chosen (`opencodeModel` null), the app sets the free `opencode/big-pickle` when this opencode lists it (`defaultOpenCodeModel` in `src/providers/opencode-acp.ts`), because opencode's own default follows the environment: with an `OPENAI_API_KEY` set it starts on a paid OpenAI model. A pick in the menu is saved and wins; it is never saved for the default.
- Approvals are the same `session/request_permission` card as Grok Build (previously Cursor); the permission parser is
  shared (`permissionResult` in `cursor-acp.ts`). Auto and Accept edits stay Claude-only. There is
  no opencode `--force`, so Run Everything is not a flag: the opt-in **Everything** permission mode
  hands opencode a `{"*": "allow"}` permission config (`opencodeConfig()`), stays out of memory
  after a restart, and switches between the modes by restarting the process (the launch key covers
  the config). The menu is Ask, Plan and Everything.
- `session/new` answers `configOptions` (a `model` option with `provider/model` values, plus a
  `mode` option) instead of Grok Build's `models`; `parseModels` handles both shapes. Do not hardcode
  opencode model ids; they change.
- opencode authenticates with the credentials it already stores, so `initialize` alone suffices;
  do not start an `authenticate` login flow.
- Tests must not need an opencode login or a live agent. Fake the ACP process, as
  `test/opencode-acp.test.ts` does.
- **One-click install** (`src/install-opencode.ts`: Windows, macOS and Linux, x64 and arm64; the Linux build is the glibc one, so musl systems fall back to the manual install): when opencode is missing the page shows a card (from the Brain menu, and
  on connect in basic mode). It names GitHub, the size and the folder, and fetches nothing until the button is pressed. The install downloads the
  **pinned** release, checks its SHA-256, unpacks it with the system's `tar` (zip on Windows and macOS, tar.gz on Linux), runs it to see the pinned version, and moves it into
  `data/tools/opencode-<version>/`. It never touches the PATH or a copy the user installed; `brainProgram("opencode")` is `OPENCODE_BIN`, then
  that copy, then the plain name. The `install-brain` message and `/install-opencode` are refused from a phone (they fetch and run a program), and so is `/doctor` (it names folders and programs); `/install-opencode` asks the same card question whatever else is installed (`opencodeOffer(true)`), the program order is `OPENCODE_BIN`, then the app's own copy, then the PATH, and the opencode launch key includes the program so installing the copy restarts a running PATH one. Keep it opt-in, keep the
  checksum, and keep the pin out of reach of `latest` (see "Before a release" below). Tests fake the network and the unpacker; nothing is downloaded.

**Antigravity** (`src/providers/antigravity.ts`, `antigravity-acp.ts`) is `agy acp`, the same Agent Client Protocol as Grok Build (previously Cursor) and opencode,
with the user's own install and sign-in (`ANTIGRAVITY_BIN`). Chat is ACP mode `ask`, plan is `plan`, anything else in work mode is `agent`; the menu is Ask, Plan and Run everything (opt-in, memory only, like opencode's; Auto and Accept edits stay Claude-only). Approvals are the shared `session/request_permission` card. Tests fake the ACP process (`test/antigravity-acp.test.ts`).

**Skills that ship with the app** (`skills/<name>/SKILL.md`, `src/app-skills.ts`): written steps any brain can read through the `browser_skill` tool, so they exist where the built-in browser does (desktop, work mode). They are public and MIT: nothing personal, no franchise names, under about 4,000 characters so a 16k context has room, and written for the `browser_*` tools. `.claude/skills/` is for working on this repo and does not ship.

**The built-in browser** (`app/browser-window.cjs`, `src/browser-service.ts`, `src/browser-mcp.ts`, `src/browser-guard.cjs`, `docs/browser-plan.md`) is wired automatically in work
mode in the desktop app (never from a phone), and asks once per session on first use — even when `Run everything` is on — before running any browser action (resets on restart or `/browser off`). The pane runs a separate partition (`persist:agent-browser`) and is driven through native Electron APIs (with brief CDP attachment only for file input uploads); the brains get its tools from a loopback MCP server
with a random token (or native function tools for Ollama). `src/browser-guard.cjs` refuses loopback and private addresses on every navigation, redirect and subresource, and lives in `src/` because both the shell and the server
need it (an installed app has no `app/` beside `src/`). No user-agent spoofing or solving of checks. Each model turn costs far more than a browser action, so keep the turns few: an action that changes the page also returns what changed (`formatUpdate`; only once the session is allowed, so an Allow once never shows a page), `browser_batch` runs up to ten actions (stopped by Stop, `abort()`), and `browser_find` searches the page. Refs stay the same for as long as the element lives. A screenshot is scaled to one pixel per page pixel, because `browser_click` takes positions read off it.

**Ollama** (`src/providers/ollama.ts`, tools in `ollama-tools.ts`) is chat, and work mode for models that take
tool calls. Ollama only runs the model, so the tools and the call loop are ours: `read_file`, `grep`,
`bash`, `write_file` (new files) and `edit_file` (replace exact text once, or all of it with `replace_all`), run in the project folder with paths checked against the folder (symlinks followed).

- `canUseTools` is true only when `/api/show` lists the `tools` capability, the model is a known family
  (an Ollama too old to report capabilities), or the user vouches with `COMPANION_OLLAMA_TOOLS`.
  Check it again when the model changes (`checkTools()`); never assume it.
- Every `bash` command, `write_file` and `edit_file` goes through the approval card (`permission` events); only
  Read and Grep are pre-approved, from the same allow-list as the other brains. The menu is Ask, Plan and Run everything
  (plan offers the read-only tools only). Run everything is the opt-in `everything` mode the owner asked for: it skips the card in
  `runCall` (`src/providers/ollama.ts`), is off at every start, is not saved, is refused from a phone until the computer says yes (`remoteGate`), and
  the folder checks in the tools still apply. Do not make it the default, and do not add any other skip-approval path. "Allow for this session" covers every later `write_file` or `edit_file` in the same project folder (those tools cannot leave it), but a `bash` command only as written; changing the folder or resetting the conversation ends the grant.
- Keep a turn cap (the user's `ollamaSteps`, 36 by default, `MAX_TOOL_ROUNDS`; hitting it sends `step-limit` and the page offers Continue), the result and file size caps, and the experimental warning in
  the README, the site and the work-mode notice: how well a local model uses tools is the user's own
  responsibility, and the app does not vouch for any model.
- The context size asked of Ollama with tools (`num_ctx`) is the user's pick (`ollamaContext` in settings, the menu in work mode), capped at the model's own limit from `/api/show`; `COMPANION_OLLAMA_CTX` wins and locks the menu.
- A history with a tool call but no answer to it is invalid for Ollama; keep `trimHistory` and the stop
  handling dropping such calls.
- With Ollama as the brain and no model named, the first installed one is used (`refreshOllamaModels`, in memory). A message that cannot be
  sent yet (no model, Ollama not running) is neither sent nor kept in the log (`notReady` in `src/turn-service.ts`).
- Tests fake the Ollama server (`test/ollama-work.test.ts`, `test/server.test.ts`); no real model or install in CI.

**Basic mode** (`src/providers/scripted.ts`) is what runs when the chosen command-line brain is not installed (or, on a first start, none is):
the browser demo's rule-based reader (`public/script.js`, shared with `demo/`) answers with the same tags a model writes. It has no tools, so
no work mode and nothing to approve; it opens with a greeting that says it is a script and how to get a brain (opencode first), and never
passes for a model. It is a state of the server (`basicMode`, in `mode.basic`), not a saved provider: nothing is written to settings for it,
its transcript is saved as `"basic"` and dropped once a real brain runs, and choosing a real brain in the menu ends it. On a first start another
installed brain is used instead, in memory only; a brain the user chose that has since gone missing is not swapped.

Switching brains starts a new conversation. The brains do not share memory.

### Branches and releases

- **`main` is released code and `dev` is where work happens.** Commit to `dev`. Merge `dev` into `main` only
  when the owner says to release and the checks below pass on it. Never push `main` or a tag unasked.
- **Every push to `main` is a release with a new version.** The last commit on `dev` before the merge raises
  `version` in `package.json` (a minor number for a feature, a patch number for a fix or a docs-only change;
  the project is 0.x). The bump goes into `package-lock.json` too (`npm install --package-lock-only`; `test/lockfile.test.ts` and CI fail
  otherwise: a lockfile npm would rewrite makes a fresh clone look modified). After the merge, tag that commit on `main` with an
  annotated `vX.Y.Z` and push `main` and the tag together. Release notes are optional. A release that changes only documentation (or tests) is tagged `git tag -a vX.Y.Z -m "[docs-only] ..."`: the workflow then builds nothing, and `installerVersion` in `package.json` stays at the last version that has installers, so the Download page keeps linking to files that exist (`site/build.mjs`); a release with installers sets both numbers equal. The tag push builds the installers (`.github/workflows/release.yml`) and attaches them to the release, which stays a draft until the owner publishes it; `app/package.json` needs the same version as the root one.
- **`main` pins only a creator tag that exists** on the creator's remote (`package.json`), because a fresh
  clone gets `main`. The creator has the same `dev` and `main` flow and tags its own releases. Work that needs
  unreleased creator code runs against the creator's `dev` through `CREATOR_SRC`, and the pin moves to the new
  tag in the release commit.
- **Before a release, sanity check the opencode pin** (`OPENCODE_PIN` in `src/install-opencode.ts`: the one version, package names, sizes and SHA-256 the
  one-click install fetches). It is pinned on purpose, so it does not move by itself and nothing checks it for you. Look at whether the pinned release is
  still the one you want: `npm view @opencode/cli@<pinned> version` (it must still exist; the platform packages, `@opencode/cli-*`, are what the installer
  fetches), the newest release's notes (a breaking change to `opencode acp`, which `src/providers/opencode.ts` speaks, or a security fix is a reason to
  move the pin), and that the pinned program still works with this version of the app (install it through the page on a clean `ANAICO_DATA`, pick
  opencode, send a message). To move the pin: change the version and, for each asset (`win32-*`, `darwin-*`, `linux-*`), the npm package, tarball name,
  `bytes` and `sha256` (download the tarball once and hash it), run `node --test test/install-opencode.test.ts`, and do the install by hand once. Never
  point it at `latest`. A new platform is a new row in the table, tried on that platform.
- **The documentation site and the README describe released behaviour.** The site (`site/`) is built from
  `main` by `.github/workflows/pages.yml`, together with the demo (staged into `demo/` with the creator at its pinned release), so write a
  change's documentation on `dev` and let the release publish it. The clone commands in the README and on the getting-started page take the
  pinned creator release (`git clone --branch <ref>`); `test/docs.test.ts` checks them against `package.json`.
- **When the owner's own app runs from a checkout, leave that checkout on `main`.** The server serves `public/`
  from disk, so switching branches under a running app changes the page it serves. Work on `dev` in a second
  worktree (`git worktree add ../anime_ai_companion-dev dev`, then link `node_modules` into it).
- **Pull requests from other people go to `dev`.**

### Checks

```bash
npm run typecheck
npm test
```

`./check.sh` runs both the way CI does (plus the lockfile check) and fails on skipped tests, uncommitted files or a creator that is not at the
pinned tag; `./check.sh --full` is the release set (oldest Node, docs site, staged demo). Run it before every push; `--install-hook` makes
git do so (`.githooks/pre-push`, which runs `--full` for a push to `main`).

`npm run typecheck` also checks the page's JavaScript (`public/*.js`, `tsconfig.frontend.json`, loosely: no strict mode,
and `$("id")` is typed `any`). The `.d.ts` files next to those modules are what the page and the tests import, so keep them
in step. Renderer tests look for `../anime-character-creator/ts/src` (or `CREATOR_SRC`, which is that folder, the creator's TypeScript)
and skip if it is missing. No Python is involved (`pyproject.toml` and `.python-version` are only for the optional picture-pack tools). `test/server.test.ts` runs a throwaway copy of the whole app (its own `data/`, a random port) against a stand-in
`claude` and a fake Ollama (`test/helpers/server.ts`) and drives it over the websocket: queueing, cards, notes, skills,
work mode, the shell opt-out, local tools and the origin check. It is the net for changing `src/server.ts`, and it needs the
creator's TypeScript like the renderer tests (it skips without it). Add a test there when you change what the page is
told. Keep new tests passing without a Claude, Grok Build (previously Cursor) or opencode login. Nothing is skipped on Windows: a fake `claude`, `opencode` or `cursor-agent`
is a Node script written with `writeStandIn` (`test/helpers/standin.ts`; on Windows it becomes a real `.exe` launcher, because a script cannot be
started by name and a `.cmd` cannot carry `claude`'s long multi-line arguments), a test that has to say something in a system's own words
(a shell command, a permission bit, a path) branches on `process.platform` inside the test, and scratch folders are removed with `removeDir`
(`test/helpers/platform.ts`), because Windows will not delete a folder a program has only just left. Edit files with a tool that keeps their
encoding (no byte order mark, no re-encoded characters): `Set-Content` in Windows PowerShell does both. `test/browser-demo.test.ts` drives the demo's stand-in server
against a fake renderer and a fake model and checks the staged folder; `test/demo-stage.test.ts` stages the demo for real and checks that it has no Python, is under 2 MB
and draws the server's bytes from its compiled modules; `test/frame-pack.test.ts` and `test/pack-avatar.test.ts` cover packs and
the pose pictures. Before a release also run the suite against a clean checkout of the pinned creator release (`CREATOR_SRC=<its ts/src> npm test`)
and on the oldest Node (`npx --yes node@22.18 --test "test/**/*.test.ts"`).

To watch a change work without touching anyone's real `data/`, run a copy of the repo with its own
`data/`, a spare `PORT`, and (for the Claude brain) a stand-in `claude` first on the `PATH`.
