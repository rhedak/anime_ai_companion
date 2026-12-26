---
name: make-story
description: Write, check, try out and publish a Story mode story (a new one, a new year or chapter, more choices or endings), including fan stories that ship as downloads from the packs repository. Use when the owner wants to write or extend a story, play-test it without a brain or on a phone, or publish it. For its pictures use make-story-art.
---

# Making a story

The format and the engine are documented: `site/pages/story-mode.md` ("Your own story") and the Story mode entry in
`AGENTS.md`. This is the way of working and the tools.

## Where it lives

- Original, MIT stories: `stories/<id>/` here; bundled with the app and the demo.
- **Fan stories and other people's characters: never in this repository.** `../anime_ai_companion-packs`:
  `stories-src/<id>/` (what is downloaded: `story.json`, `NOTICE.md`, pictures), `stories-src/<id>.publish.json`
  (notice, credit, `aiMade`), `stories-art/<id>/` (what the pictures are made from, and the outline). Summaries and
  directions in our own words, nothing quoted from a book, and a NOTICE that says it is unofficial and non-commercial.

## Writing

1. Agree an outline first, as a table of beats, choices and endings, and keep it in `stories-art/<id>/outline.md`
   with the open decisions marked. One book or year at a time; a small main path that works, more choices later.
2. Write `story.json`. To play in the demo without a brain every beat needs a `script` and every choice a `label`, and should have a `reply`: one paragraph that answers the choice before the next scene (what the player does, and how the others take it), or the demo jumps on as if the choice was not heard. Keep a reply to what that choice does; what follows belongs to the next scene's script.
   Use `variants` when a past choice changes the whole scene, and `also` for a line or two added by it (`"before": true`
   puts it first). Say what the brain should remember in the beat's `direction`: the app ignores `script`. The brain gets a beat's
   `direction` in the reply that opens the scene and again in the reply that answers the player there, so write both
   what happens and where it stops.
3. A scene can have pictures (files in `scenes/`). The demo and the page step through a scene a paragraph at a time: put
   `[picture name]` at the start of each paragraph the picture shows, in `text`, `variants` and `also`, and nowhere it would
   give something away. Set the beat's `"art"` too: the full app shows it on the last paragraph of the scene the brain
   writes. Draw the moment before the choice, and give the routes where it would be wrong their own (`art.variants`, an
   empty `id` for none); a person who may not be there is the usual reason. `make-story-art` has the sources.
   A later year or sequel sets `carryOver` (`site/pages/story-mode.md`, "A story that continues another"): which endings
   carry, a prefix for the earlier flags (`y1_`), whose numbers come over, a `fresh` start (the book's path) and `recap`
   lines for the brain. Test the carried flags in `requires` and `also` like the story's own, and play it both fresh and
   from each ending the earlier story allows.
4. Check every path:

   ```bash
   node .claude/skills/make-story/scripts/walk-story.ts <story-folder>/story.json   # the app's engine
   node .claude/skills/make-story/scripts/walk-demo.mjs <story-folder>/story.json   # the way the demo plays it
   ```

   Both end with `no problems` and should reach every ending. For a story with `carryOver`, `walk-demo.mjs` also starts from
   every end state of the earlier story that carries over (it looks for that story's folder next to this one, or takes its
   `story.json` as a second argument), so lines that test the earlier flags or need carried trust count as shown.

## Try it

```bash
node .claude/skills/make-story/scripts/try-story.mjs ../anime_ai_companion-packs/stories-src/<id> --out <scratch>/try
```

Give several story folders to stage them together, for example a sequel and the story it continues: play the first to an
ending, then open the sequel and start it from that game.

It stages the demo with the unpublished story as a download and prints how to serve it; `?story=<id>` opens the story
directly. Run it again after a change and reload. To view it with the built-in browser, add a temporary static-server
entry to `.claude/launch.json` and restore the file afterwards. Look at a phone size (375 × 812) and a desktop one,
play to an ending and open its credits. For the owner's phone over the local network, serve on `0.0.0.0` only when they
ask, say that anyone on the network can open it, and stop it when they are done.

## A trailer

A social media trailer (1080 x 1920) is recorded from the real app with the tools of `trailer/`. A fan story's script lives with its art, in the
packs repository (`stories-art/<id>/trailer/make.mjs`; Year One is the worked example, its header says how to run it): a hook from the scene
pictures, the browser demo's choices, a typed answer to a real brain, Work mode adding a scene to a copy of the story, and an end card with
the disclaimer. It spends the owner's plan, so say so. Read every scene's stills before handing it over (the words are the model's, and a take
can be wrong), and scan the frames for anything personal. It shows unreleased work as soon as `dev` is ahead: say what has to be released and
published before it may be posted.

Before the scenes with a brain, run `claude auth status`: the recorder's `claude` uses the command-line login, and an
expired one only shows as a scene where no answer begins (the owner signs in, not the agent). The script never clicks
**Allow**: the Work mode scene ends on the approval card, then denies it. Check that the typed line fits the text on
screen in that route, and delete a thrown-away take's clip before cutting.

## Publish (only on the owner's word; each push and run is its own yes)

1. The app side first: the engine commit the story needs is on GitHub (`dev`).
2. Packs repository: set `COMPANION_REF` in `.github/workflows/publish-story.yml` to such a commit, and get the branch
   onto `main` (a workflow can only be started once it is there).
3. Run **Publish story** with the id and a version higher than the published one (the demo fetches a story again only
   for a newer version). It builds the archive, releases it and updates `site/stories.json`.
4. Try `?story=<id>` on the live demo. The app itself shows downloadable stories from the release that has Story
   downloads on (`release-companion`).
