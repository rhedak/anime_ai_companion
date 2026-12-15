---
name: gflow-cli
description: Draw story pictures (scenes, endings, backgrounds, character sheets) with gflow-cli, Google Flow from the terminal (Nano Banana 3), on the owner's signed-in profile. Covers the command, the shared daily allowance, failures, the profile lock when several sessions draw, and the Chrome window that jumps in front on macOS. Use with make-story-art when a story needs new pictures.
---

# gflow-cli (Google Flow from the terminal)

[gflow-cli](https://github.com/ffroliva/gflow-cli) is an **unofficial** tool (not Google's) that drives Google Flow
with a saved browser session on the owner's account (profile `henrik-kekusu`, installed with
`uv tool install`; since 15 December 2026 a local build ahead of the latest release, see "Installed build" below). Year Two's pictures were drawn with it (`../anime_ai_companion-packs/stories-art/malfoid-year2/`:
`draw.py`, `scenes.json`, `sheets.json`, `prompts.md`). The webcomic repository's skill
(`../malfoid-webcomic/.claude/skills/gflow-cli/SKILL.md`) has more: video, upscaling, setup.

Where the pictures go and how they are filed is `make-story-art`: everything a fan story is made from lives in the
packs repository under `stories-art/<id>/`, never in this repository.

## Rules
- **Images spend no credits**, but use a small daily allowance of unknown size, shared by every session on the
  profile (the webcomic draws with it too). **Never generate video** from here: it spends the owner's credits.
- **Never sign in, accept terms or run `gflow auth login` / `gflow auth accept-upload-terms`** for the owner.
- One draw at a time, **30 s apart** (owner, 15 December 2026). The bot checks seen so far came when several sessions
  drew in parallel, seconds apart; one session drawing in turn with 30 s pauses has not been blocked. One submit per
  attempt.
- No names from the source work in a prompt.

## Drawing
```bash
gflow image i2i "PROMPT" --ref sheet.jpg --ref place.png --model nano3 --aspect 4:3 --count 1 --out-file stories-art/<id>/originals/NAME.jpg
gflow image t2i "PROMPT" --model nano3 --aspect 16:9 --count 1 --out-file stories-art/<id>/originals/NAME.jpg
```
- **Always `--model nano3` and `--aspect`** (defaults are `nano2` and 9:16). Scenes 4:3, endings 3:4, backgrounds
  16:9, character sheets 9:16. No other shapes except 1:1.
- `--ref` repeats and keeps its order: say "Reference 1, 2, …" in the prompt and what each is for. Local files upload
  by themselves.
- The file is saved as `.jpg` whatever the name says. 4:3 is 2336x1752. About two minutes each; allow 30 minutes per
  call when the profile may be busy (below).
- For a set, copy Year Two's `draw.py` (it skips what exists, waits for the profile, stops on a real failure, draws 30 s apart) and keep
  the prompts in a JSON file next to it, so every picture can be drawn again.
- Look at every picture at full size before using it, and note the prompt and references in `prompts.md`.

## Failures
- **Allowance used up:** the command does not say so. It ends with `TransportTimeoutError` (exit 9, "no image result
  within 180s of clicking submit"), while Flow's project page says "You've reached your usage limit … You have not been
  charged". After such a timeout, stop drawing for the day (Gemini in Chrome is the other route, `make-story-art`).
  Seen on 14 December 2026 after about 30 draws on the profile in one day.
- **Exit 10, "unusual activity" (`WafRejectionError`):** not charged. Stop and wait 30 to 60 minutes. Seen on
  14 December 2026 when several sessions drew in parallel, seconds apart.
- **Exit 23, `UiSelectorDriftError`, "the new-project button ... did not become visible"** (15 December 2026): Flow's
  home page was redesigned and the project list moved behind a Projects (grid) tab. The plain 0.117.0 and 0.118.0
  releases fail every draw without `--project` this way; nothing is drawn or spent. Fixed in release 0.118.1 and the
  installed build: gflow selects the Projects tab itself. On an older release, pass `--project <existing project id>`
  (`gflow data list projects`).
- **A refused prompt:** report it to the owner; do not disguise the request to get past a filter.

## Several sessions on one profile
Only one gflow command can use the profile at a time; another one fails with `ProfileLockedError` (exit 11, not
charged). Never close or kill another session's Chrome. Put `GFLOW_CLI_LEASE_WAIT_SECONDS=1800` before the command
(or in the script's environment) to wait for the profile instead. That also keeps sessions from drawing seconds apart,
which is what triggered the bot checks.

## The Chrome window jumps in front (macOS, measured 14 December 2026)
- Draws that go through Flow's own page, such as `i2i` with two or more local `--ref` files, open a visible Chrome.
  Its default off-screen position does not work on macOS: the window lands in the top-left corner and takes the
  keyboard while the owner works, at launch and again during the run.
- **Fixed in the installed build:** gflow hides its own Chrome (only that one, not the owner's) right after launch,
  so the draw stays headed and only a brief flash at launch remains. Do not add `--browser-visibility headless`. Leave
  `GFLOW_CLI_BROWSER_WINDOW_POSITION` unset (`0,0` shows the window on purpose).

## Installed build (15 December 2026)
`gflow --version` says 0.118.1, but it is a local build of branch `local/gflow-dev-2088` in `~/git/gflow-cli`:
gflow-cli's `develop` of 15 December 2026, which holds release 0.118.1 (Flow's new home page) and
[#2095](https://github.com/ffroliva/gflow-cli/pull/2095) (the owner's hidden-window fix, not released yet), plus
[PR #2088](https://github.com/ffroliva/gflow-cli/pull/2088) (full-size images from the direct image route, not merged
yet). Checked: offline tests and `project create`.
- **Do not run `gflow update` or `uv tool upgrade gflow-cli`** until a release's CHANGELOG has the macOS window hide
  (#2095) and the full-size image fix (#2088 or #2086): an older release would drop them.
- Back to the plain release: `uv tool install --force 'gflow-cli==0.118.1'`, then add `--browser-visibility headless`
  by hand. A direct `t2i` there may save a 512 px preview: check the size.
