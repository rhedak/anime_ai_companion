# Story mode

**Story**, beside Chat and Work at the top, is a short visual novel that your brain writes as you play. You type what you say or do, and the
characters answer. The one that comes with the app is *Autumn at Minazuki*: three days at a university in a valley town, with Risa and Franzi.

It needs a brain (Claude Code, Grok Build (previously Cursor), opencode, Antigravity or Ollama). It is a conversation of its own: she has no
tools in it, and nothing from it goes into your chat or into what she remembers about you. It uses your plan or your computer like any chat
does. How good the writing is depends on the model.

## Playing

- The game saves itself after every scene, and **Save / Load** has three slots of your own. Saves are in `data/story-saves/`.
- **Stop** drops the scene being written.
- **Status** shows where you are in the story, and `/story status` says the same in chat.
- If you keep leaving the story behind, she offers to switch to Work mode and write a new one with you.

The [browser demo](demo/) has the same story with choices to pick instead of typing.

## Your own story

A story is a folder `data/stories/<name>/` with a `story.json` in it. The easiest start is a copy of
[`stories/university-town/story.json`](../../stories/university-town/story.json), or asking her in Work mode to write one. The folder name and the
file's `id` must be the same: lower-case letters, digits, `-` and `_`.

The file needs `"format": 1`, the `id`, a `title` and at least one beat. A beat is a scene: where and when it is, who is there, what should
happen, and the `branches` that lead on. A beat with an `ending` closes the story. A file that cannot be read is left out of the list.

Pictures are optional, and go in the same folder:

| Picture | File |
| --- | --- |
| A scene's background | `backgrounds/<id>.webp`, the `bg` of a location |
| An ending's illustration | `endings/<id>.webp`, the `id` of an ending |
| You | `protagonist.webp` |

`.png` and `.jpg` work too. A character is drawn with the [picture pack](../../docs/frame-packs.md) named in its `pack` line, and shown by name when you
do not have that pack.
