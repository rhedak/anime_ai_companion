---
name: make-story-art
description: Make or redo the pictures of a Story mode story (character sprites with expressions, the protagonist portrait, backgrounds, one illustration per ending) from approved character sheets and room paintings, using the bundled script, a local FLUX.2 klein for faces and Gemini in Chrome for new scenes. Use when a story needs art, a character sheet changed, or an ending or place has no picture yet.
---

# Pictures for a story

The engine needs no work for any of these: a file with the right name is picked up (`site/pages/story-mode.md`, "Pictures").

| Files in the story folder | Size | Notes |
| --- | --- | --- |
| `sprites/<character or look>/<emotion>.webp` | 560 × 960, transparent | `neutral` is enough to start |
| `protagonist.webp` | 384 × 384 | a bust |
| `backgrounds/<place id>.webp` | 1600 × 900 | the page crops to a phone's screen by itself; keep the subject in the middle |
| `endings/<ending id>.webp` | 1050 × 1400 | replaces the sprites at that ending; also behind the credits, cropped on a wide screen |
| `scenes/<name>.webp` | any shape, at most 1600 | a beat's `art` and `[picture …]` marks: fades in over the sprites. `places` keeps the shape, so a comic panel is not cut |

A fan story's pictures never go into this repository (see `AGENTS.md`): they live in the packs repository,
`../anime_ai_companion-packs`, the story in `stories-src/<id>/` and **everything it is made from** in
`stories-art/<id>/`. Nothing that cannot be redrawn identically may stay in a temporary folder: commit face edits,
masks, full-size generated pictures and the prompts in the same turn they are accepted.

## The script

`scripts/story_art.py <art.json> <step> --work <scratch folder>`; run it with no step to see the steps. `--out`
writes somewhere else than the story folder, to compare before replacing. Year One of the packs repository
(`stories-art/malfoid-year1/art.json`) is the worked example; all its pictures rebuild byte for byte.

`art.json`: `sheets` (folder of the sheets, `<name>-front.png`), `story`, `masks`, `faceEdits`, `protagonist`,
`backgrounds` and `endings` (id to source picture), and `characters`, each with `id` (the sprite folder), `sheet`,
`height` in the 560 × 960 canvas (tallest first: it is what makes them stand right next to each other), and for
expressions `head` (side of the head crop as a share of the sheet's width), `face` (the percent box an expression may
change), `who` (for the edit prompt), `expressions`, `skip`, `glasses`, `keep` (an extra sentence for the prompt).
Cut-out settings are described at `cut_sheet` in the script.

### Sprites, in order

1. **Check each sheet is the right one** before anything: read its name and date, and open it. Sheets of the same
   person at another age or year look alike (Year One was first made with a ten-years-too-young one).
2. `mask` (macOS, Apple's segmentation), then `cut`, then `check` and look at `figures.png` and `hands.png`.
   Background left inside curls, a missing pale hand or a specked outline is fixed with that character's cut-out settings.
3. `heads`, read each `face` box off `heads.png` into `art.json`.
4. `faces` (needs torch and diffusers with FLUX.2 klein 4B already downloaded; on the owner's Mac
   `HF_HUB_OFFLINE=1 ../malfoid-webcomic/.venv/bin/python`). Name an edit to draw it again; `SEED` changes the draw.
5. `paste`, `check`, and look at `expressions.png`. A face that sits shifted or doubled means the model reframed the
   head: copy the edit aside, run `align <sheet>.<emotion>`, paste again, and nudge `face` if the glasses double.
   An expression that reads as another one (a "thinking" that looks sad) goes into `skip`.
6. `compose`, then look at the sprites in the demo (`make-story`, "Try it").

### Backgrounds

Reuse the webcomic's place paintings first (`../malfoid-webcomic/bible/refs/places`): put them in `backgrounds` and run
`places`. Only paint what has none, with a place painting as the style reference.

### Scene pictures from the webcomic

Look in the webcomic's `art/chNN/` (textless panels; `script/chNN.yaml` says what each one shows) before drawing a scene.
Take a panel only when it shows what the story's `direction` says: the right people and clothes, the moment before the
choice, and nothing that happens differently here. Copy the one used into `stories-art/<id>/originals/` as
`scene-<name>.png` and note its panel in `prompts.md`. That repository may have another agent's work in it: only read.

## Fixing one thing in a finished picture

For something wrong in an otherwise good picture (a doorway in the middle of a room), do not draw it again:
`scripts/fix_region.py <stories-art/<id>/fixes/<name>.json> draw` has the local FLUX.2 klein redraw a square crop
(run it with the same Python as `faces`), you pick a seed, and `apply` pastes it back only inside the area you
name, with a figure in front cut out and left as it was. Point `art.json` at the fixed file, keep the source,
commit the fix with its accepted drawing and mask. Year One's `fixes/halloween-feast.json` is the worked example.

## New pictures with Gemini

For scenes with no painting: endings, and rooms the webcomic does not have. The click-by-click steps are the
`gemini-imagine-drive` skill in the webcomic repository (`../malfoid-webcomic/.claude/skills/`); read it. What differs
for stories:

- **Look at https://gemini.google.com/usage first**, and again when requests start failing, to tell a limit from a refusal.
- Only the signed-in website. Never a paid Gemini API key. No names from the source work in a prompt.
- Endings are 3:4, scene pictures 4:3, backgrounds 16:9. Model picker on **Auto**, so a set keeps one style.
- Look for what the scene must not imply: two children side by side came out holding hands, and "a wide step apart
  and not touching" fixed it. A picture with character sheets cost about 3% of a Pro usage window.
- One tab, one request at a time, and leave the tab alone until it answers (50 to 90 s).
- What a failure looks like, and what to do:
  - "I was not able to generate that image": a refusal. Do not keep rewording it; tell the owner and offer another way.
  - "An error has occurred": press Try again once.
  - The page falls back to its start with the prompt back in the box and no answer: nothing was made; one more try at most.
  - "Creating your image" for over five minutes: leave it and look at that chat later.
  - So far the declined or dropped ones were mostly scenes with several children, and every one of them worked a day
    later with the same prompt and references. Leave it for another day before changing the picture.
- Download with `scripts/take-download.sh <stories-art/<id>/originals/<name>.jpeg> <width>x<height>` right after
  clicking "Download full-sized image" (3:4 is 1752x2336, 16:9 is 2720x1530), then look at the picture at full size
  (hands, eyes, stray text) before using it. Someone else may be using Gemini on the same computer: never move a
  download you have not looked at into place, and put one that is not yours back in `~/Downloads`.
- Add it to `art.json`, run `places <id>`, and write the exact prompt, the references and what came of it, declined
  ones too, into `stories-art/<id>/prompts.md`.

Other makers: Grok Imagine (the webcomic's main model, its `grok-imagine-drive` skill) spends the owner's allowance,
so ask first; the local FLUX.2 klein is free and offline but weaker on several characters at once.
