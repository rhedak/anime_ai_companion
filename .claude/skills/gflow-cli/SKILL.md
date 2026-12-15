---
name: gflow-cli
description: Draw story pictures (scenes, endings, backgrounds, character sheets) with gflow-cli, Google Flow from the terminal (Nano Banana 3), on the owner's signed-in profile. Covers the command, the shared daily allowance, failures, the profile lock when several sessions draw, and the Chrome window that jumps in front on macOS. Use with make-story-art when a story needs new pictures.
---

# gflow-cli (Google Flow from the terminal)

[gflow-cli](https://github.com/ffroliva/gflow-cli) is an **unofficial** tool (not Google's) that drives Google Flow
with a saved browser session on the owner's account (profile `henrik-kekusu`, version 0.117.0, installed with
`uv tool install`). Year Two's pictures were drawn with it (`../anime_ai_companion-packs/stories-art/malfoid-year2/`:
`draw.py`, `scenes.json`, `sheets.json`, `prompts.md`). The webcomic repository's skill
(`../malfoid-webcomic/.claude/skills/gflow-cli/SKILL.md`) has more: video, upscaling, setup.

Where the pictures go and how they are filed is `make-story-art`: everything a fan story is made from lives in the
packs repository under `stories-art/<id>/`, never in this repository.

## Rules
- **Images spend no credits**, but use a small daily allowance of unknown size, shared by every session on the
  profile (the webcomic draws with it too). **Never generate video** from here: it spends the owner's credits.
- **Never sign in, accept terms or run `gflow auth login` / `gflow auth accept-upload-terms`** for the owner.
- One draw at a time, about two minutes apart: Google blocks bursts. One submit per attempt.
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
- For a set, copy Year Two's `draw.py` (it skips what exists, waits for the profile, stops on a real failure) and keep
  the prompts in a JSON file next to it, so every picture can be drawn again.
- Look at every picture at full size before using it, and note the prompt and references in `prompts.md`.

## Failures
- **Allowance used up:** the command does not say so. It ends with `TransportTimeoutError` (exit 9, "no image result
  within 180s of clicking submit"), while Flow's project page says "You've reached your usage limit … You have not been
  charged". After such a timeout, stop drawing for the day (Gemini in Chrome is the other route, `make-story-art`).
  Seen on 14 December 2026 after about 30 draws on the profile in one day.
- **Exit 10, "unusual activity" (`WafRejectionError`):** not charged. Stop and wait 30 to 60 minutes.
- **A refused prompt:** report it to the owner; do not disguise the request to get past a filter.

## Several sessions on one profile
Only one gflow command can use the profile at a time; another one fails with `ProfileLockedError` (exit 11, not
charged). Never close or kill another session's Chrome. Put `GFLOW_CLI_LEASE_WAIT_SECONDS=1800` before the command
(or in the script's environment) to wait for the profile instead.

## The Chrome window jumps in front (macOS, measured 14 December 2026)
- Draws that go through Flow's own page, such as `i2i` with two or more local `--ref` files, open a visible Chrome.
  Its default off-screen position does not work on macOS: the window lands in the top-left corner and takes the
  keyboard while the owner works, at launch and again during the run.
- **With 0.117.0, add `--browser-visibility headless`** to the command (or put `GFLOW_CLI_BROWSER_VISIBILITY=headless`
  before it; do not set it globally). No window at all. It worked for `i2i` with 2 local refs, `nano3`, 4:3, count 1
  (one try, a normal picture). gflow's authors call headless "unsupported" for these draws, and Google sometimes
  refuses headless runs: on exit 10 wait as above, then draw without the flag (the window shows again).
- **Fix offered upstream:** [gflow-cli PR #2080](https://github.com/ffroliva/gflow-cli/pull/2080) (not merged yet).
  On macOS it hides gflow's own Chrome (only that one, not the owner's) right after launch, so the draw stays headed
  and only a flash at launch remains. Before a release it runs from the checkout, which is on that branch:
  `uv run --project ~/git/gflow-cli gflow image i2i ...`. Once released: `uv tool upgrade gflow-cli`. Leave
  `GFLOW_CLI_BROWSER_WINDOW_POSITION` unset (`0,0` shows the window on purpose).
