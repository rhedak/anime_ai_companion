---
name: gflow-cli
description: Draw story pictures (scenes, endings, backgrounds, character sheets) with gflow-cli, Google Flow from the terminal (Nano Banana 3), on the owner's signed-in profile. Covers the command, the shared daily allowance, failures, the profile lock when several sessions draw, and the Chrome window that jumps in front on macOS. Use with make-story-art when a story needs new pictures.
---

# gflow-cli (Google Flow from the terminal)

[gflow-cli](https://github.com/ffroliva/gflow-cli) is an **unofficial** tool (not Google's) that drives Google Flow
with a saved browser session on the owner's account (profile `henrik-kekusu`, installed with
`uv tool install`; since 15 December 2026 a local build ahead of the latest release, see "Installed build" below). Year Two's pictures were drawn with it (`../anime_ai_companion-packs/stories-art/malfoid-year2/`:
`draw.py`, `scenes.json`, `sheets.json`, `prompts.md`). The webcomic repository's skill
(`../malfoid-webcomic/skills/gflow-cli/SKILL.md`; the file under its `.claude/skills/` only points there) has more: video,
upscaling, saved styles, setup. This copy was last brought in line with it on 22 December 2026.

Where the pictures go and how they are filed is `make-story-art`: everything a fan story is made from lives in the
packs repository under `stories-art/<id>/`, never in this repository.

## Rules
- **Images spend no credits**, but use a small daily allowance of unknown size, shared by every session on the
  profile (the webcomic draws with it too). **Never generate video** from here: it spends the owner's credits.
- **Never sign in, accept terms or run `gflow auth login` / `gflow auth accept-upload-terms`** for the owner.
- One draw at a time, **30 s apart** (owner, 15 December 2026). The bot checks we hit came when several sessions
  drew in parallel, seconds apart, not from one session drawing in turn. A 10 s trial ended in a bot check after about
  45 draws that day. One submit per attempt, and say so before a second one.
- No names from the source work in a prompt.
- **A refused prompt:** report it first. One honest clarification is then allowed (say plainly what the scene is, hide
  nothing). Never disguise the request to get past a filter.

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
`draw.py` prints only its own summary line. gflow's own record of a failed draw, with Flow's wording, is in the
`operations` table of `~/Library/Application Support/gflow-cli/gflow.db` (`error_type`, `error_detail`; read only, and
leave the profile folder beside it alone). `gflow data usage` estimates how many images were drawn and when the limit
resets.

- **Daily limit: exit 47, `ModelQuotaReachedError`** (`PUBLIC_ERROR_PER_MODEL_DAILY_QUOTA_REACHED_UPGRADEABLE`), not
  charged. The error names a reset time. The owner (22 December 2026): gflow can usually draw some more after an hour's
  cooldown, so after an hour try **one** picture; if it is refused again, leave it until the reset. On 22 December the
  limit came after 75 counted images in the window.
- **A used-up allowance can also show only as a timeout** (`TransportTimeoutError`, exit 9, `charged: maybe`; seen
  14 December 2026). On exit 9, look at the incident's `sensitive/screenshot.png` for Flow's "You've reached your usage
  limit" tile before sending again.
- **Bot check: exit 10, "unusual activity" (`WafRejectionError`, `PUBLIC_ERROR_UNUSUAL_ACTIVITY`):** not charged.
  Stop and wait 30 to 60 minutes, and **send no draw at all in that time: every early try resets the one-hour
  cooldown** (owner, 17 December 2026). Note the time.
- **Exit 23, `UiSelectorDriftError`, "the new-project button ... did not become visible":** nothing is drawn or spent.
  Flow's redesigned home page (fixed in release 0.118.1) or its walkthrough tour overlay (seen 16 December 2026, since
  ended on this profile; [PR #2126](https://github.com/ffroliva/gflow-cli/pull/2126)). Do not reinstall: pass
  `--project <existing project id>` (`gflow data list projects`; `GFLOW_PROJECT` for `draw.py`).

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
gflow-cli's `develop` of 15 December 2026, which holds release 0.118.1 and
[#2095](https://github.com/ffroliva/gflow-cli/pull/2095) (hidden window, not released yet), plus
[PR #2088](https://github.com/ffroliva/gflow-cli/pull/2088) (full-size images from the direct image route, not merged
yet).
- **Do not run `gflow update` or `uv tool upgrade gflow-cli`** until a release's CHANGELOG has the macOS window hide
  (#2095) and the full-size image fix (#2088 or #2086): an older release would drop them.
- Back to the plain release: `uv tool install --force 'gflow-cli==0.118.1'`, then add `--browser-visibility headless`
  by hand (the window). A direct `t2i` there may save a 512 px preview: check the size.
