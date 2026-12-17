# Story mode

**Story**, beside Chat and Work at the top, is a short visual novel that your brain writes as you play. You type what you say or do, and the
characters answer. The one that comes with the app is *Autumn at Minazuki*: three days at a university in a valley town, with Risa and Franzi.

It needs a brain (Claude Code, Grok Build (previously Cursor), opencode, Antigravity or Ollama). It is a conversation of its own: she has no
tools in it, and nothing from it goes into your chat or into what she remembers about you. It uses your plan or your computer like any chat
does. How good the writing is depends on the model.

## Playing

- Your words move the story on when they do what the moment calls for. A question or small talk is answered in the same scene.
- You can type before a scene has finished. The rest of it appears, the character reacts to what you said and leads back, and the story does not move on.
- The brain can be changed under **Options**. The story stays where it is, and Chat starts a new conversation.
- The game saves itself after every scene, and **Save / Load** has three slots of your own. Saves are in `data/story-saves/`.
- **Stop** drops the scene being written.
- **Status** shows where you are in the story, and `/story status` says the same in chat.
- A scene longer than the screen is read a page at a time: **Next**, or a tap on the text, turns the page, and the choices come at the end. **Auto**, beside it, scrolls the text by itself; set its speed under **Options**.
- **Read aloud** reads the newest scene with your device's voice and turns the pages as it goes. The voice and its speed are under **Options**; a voice marked online sends the text to its maker.
- **Hide text** puts the writing away so you can look at the picture; tap the picture to bring it back. The bar with your portrait folds away with its arrow. On a phone the picture fills the screen and the writing lies over it, the characters are shown closer while the text is up, and **Stories**, **Save / Load** and **Status** are behind the ☰ button.
- If you keep leaving the story behind, she offers to switch to Work mode and write a new one with you.

The [browser demo](demo/) has the same story with choices to pick instead of typing.

## Stories to download

Some stories cannot come with the app, such as fan stories about other people's characters, so they are on the packs site instead. At the
bottom of the Story picker, **Show stories to download…** fetches the list from there (that site sees your IP address); nothing is fetched
before you press it. Each story says what it is and whose characters it uses. **Download** asks first, with the size and the server it comes
from, and nothing is downloaded before your yes.

A download is checked before it is used: its size and checksum must match the list, it may contain only a `story.json`, its `NOTICE.md` (its
terms) and pictures, and the story must be readable. It is saved in `data/stories/<name>/` and then plays like any other. When the list has a
newer version, the same place offers an update, which replaces the copy only after your yes. A folder of your own with the same name is never
replaced. `COMPANION_STORY_INDEX` points at another list, or `off` turns it off.

The browser demo has the same list. It keeps a downloaded story in your browser and shows its pictures from the packs site as you play.

A link can also open a story in the browser demo, for example `demo/?story=malfoid-year1`. Following the link downloads the story, if you do not have it yet, and drops you straight into it.

## Your own story

A story is a folder `data/stories/<name>/` with a `story.json` in it. The easiest start is a copy of
[`stories/university-town/story.json`](../../stories/university-town/story.json), or asking her in Work mode to write one. The folder name and the
file's `id` must be the same: lower-case letters, digits, `-` and `_`.

The file needs `"format": 1`, the `id`, a `title` and at least one beat. A beat is a scene: where and when it is, who is there, what should
happen, and the `branches` that lead on. A beat with an `ending` closes the story. A file that cannot be read is left out of the list.

Write what happens in a beat in its `direction`, and where it stops for the player. The brain is given it when it writes the scene, and again
when it answers what the player does there.

### Choices

Each branch is a choice: what the player does (`intent`), the beat it leads to (`nextBeat`), and what it is worth (`affection`, a number per
character, and `setFlags`). The story applies those itself when the brain takes that choice; the brain can only move to a beat that is an open
choice of the current one.

A choice can have a condition, `requires`, and is open only while it holds:

```json
{ "intent": "Call up to her and make it a race", "nextBeat": "seeker",
  "requires": { "flags": ["train_door_open"], "minAffection": { "draconia": 2 } }, "setFlags": ["flying_race"] }
```

`flags` must all be set, `notFlags` none of them, `anyFlags` at least one; `minAffection` and `maxAffection` compare each character's number.
Two choices with the same intent and opposite conditions let the story, not the player, decide how a scene goes. A flag that a condition tests
is set only by a choice (or by the brain, if the story lists it under `flags`).

`anytimeEndings` are endings the brain may go to from any beat, each with a sentence saying when (`{ "beat": "bad_expelled", "when": "Harry
keeps sneaking out after being warned" }`); the beat must have an `ending`.

While a story is on screen, the browser tab carries its title, with the face of its first character as the icon.

### A scene's own picture

A new scene comes a paragraph at a time: **Next** (or a tap) brings the following one, and with **Auto** on the text is typed at your
reading speed (set under Options) and the next one follows a second later. A paragraph can have an illustration of its own, a picture in the story's `scenes/` folder. It
fades in over the characters for that paragraph and out again after it.

A beat names its picture with `art`:

```json
"art": "troll"
"art": { "id": "troll", "variants": [ { "requires": { "flags": ["with_draconia"] }, "id": "troll-with-her" } ] }
```

`variants` are tried in order and the first whose `requires` holds gives the picture, so it can follow earlier choices. An empty `id` is no
picture on that route, for one that would show someone who is not there. Draw the moment before the player's choice, not its outcome.

With a brain, what is written cannot be matched to a paragraph in advance, so `art` comes with the **last** paragraph of the reply that
opens the scene, the moment it stops at. Your own lines are answered with the characters on screen; the button at the top brings the
picture back.

In a written-out `script` (below) you say where each picture goes, with a mark at the start of the paragraph:

```json
"script": { "text": "*You run, and a door gives way.*\n\n[picture three-headed-dog] *An enormous dog fills the room.*\n\n**Hermione:** \"Did you see?\"" }
```

A marked paragraph shows that picture, an unmarked one the characters; two marked alike in a row keep it up. Marks work in `variants` and
`also` lines too, and are never shown. A script without any gets `art` on its last paragraph. An ending's illustration comes with the last
paragraph of its scene.

### Playing without a brain

The browser demo plays a story by clicking, with no brain. For that a beat can carry its scene written out, `script`, and a choice its button
text, `label` (otherwise the button shows the `intent`). `{name}` in the text is the player's name. A script's `variants` are tried in order
and the first whose `requires` holds is shown, so one beat can read differently for a player who made other choices:

```json
"script": { "speaker": "draconia", "emotion": "neutral", "text": "*The train rocks north.* ...",
  "variants": [ { "requires": { "flags": ["flying_race"] }, "text": "..." } ] }
```

`script.also` is a list of extra lines, each with its own `requires` and `text`. Every line whose condition holds is added after the scene's
text, or before it with `"before": true`, so a reaction to a past choice is written once instead of in a variant for every combination.

A choice can also carry `reply`: a paragraph that answers it where it was made, before the next scene starts under its own heading.
Without one the demo goes straight to the next scene, which can feel as if the choice was not heard:

```json
{ "intent": "Runs for it", "label": "Run!", "nextBeat": "taken",
  "reply": "*You run. Branches whip at your face, and Fang is already ahead of you, howling.*" }
```

The full app gives the brain the `summary` and ignores `script` and `reply` (a brain answers the choice itself); the choices and their
conditions are the same in both.

### A story that continues another

A second year or a sequel can carry the player's game over. With `carryOver` in its `story.json`, starting it asks first: **start fresh**,
or **continue from** a game of the earlier story that reached an ending. Each of those is listed with its ending, its date and its numbers.
The game keeps a copy of every ending you reach, so a new game of the earlier story does not lose it.

```json
"carryOver": {
  "from": "malfoid-year1",
  "prefix": "y1_",
  "endings": ["rivals", "spark", "together"],
  "affection": ["draconia", "hermione", "ron"],
  "fresh": { "label": "Start fresh (the book's Year One)", "ending": "rivals", "endingTitle": "Rivals", "flags": ["train_refused", "seeker"] },
  "recap": [ { "requires": { "flags": ["y1_train_shook_hand"] }, "text": "Harry shook Draconia's hand on the train in first year." } ]
}
```

- `from` is the earlier story's `id`. Its title is used in the question, or `title` if that story is not installed.
- `endings` are the endings a game may carry over from: the `id` in an ending beat's `ending`, not the beat's own id. Leave it out and every
  ending can.
- The earlier game's flags come over with `prefix` in front, and so does the id of its ending (`y1_spark`). Test them in `requires` like any
  other flag. `flags` limits which ones come over.
- `affection` names the characters whose numbers come over. The others start at 0.
- `cap` is the highest number that comes over, so that a good earlier game starts you ahead without opening every choice at once.
- `fresh` is the start without a save: the ending to take as given, and its flags and numbers. They get the same prefix.
- `recap` lines whose `requires` hold at the start tell the brain what happened before. The demo shows nothing of them; write those
  reactions into the scenes with `script.also` instead.

The browser demo asks the same, with the games kept in your browser. A link to the story asks too, as long as a finished game of the earlier
story is there. Saves made in the app and saves made in the demo do not see each other.

### Other settings

| Setting | What it does |
| --- | --- |
| `when` on a beat | What the page shows instead of "Day N" (`"31 July 1991"`) |
| `protagonist.fixedName` | `true`: the player plays this named character and cannot rename them |
| `medium` | What the brain is told it narrates (default: an interactive Japanese visual novel) |
| `rules` | A list of sentences added to the brain's instructions (tone, ages, what to keep to) |
| `affectionLabel` | What the per-character number is called on the page (Trust, Friendship) |
| `workModeHandoff` | `false`: she never suggests writing a new story in Work mode |
| `speechPitch` on a character | How high **Read aloud** speaks them, `0.5` to `1.5` (`1` is the voice's own) |

### Pictures

Pictures are optional, and go in the same folder:

| Picture | File |
| --- | --- |
| A scene's background | `backgrounds/<id>.webp`, the `bg` of a location |
| An ending's illustration | `endings/<id>.webp`, the `id` of an ending |
| A scene's illustration | `scenes/<name>.webp`, the `art` of a beat (above) |
| You | `protagonist.webp` |
| A character | `sprites/<character id>/<emotion>.webp` |
| A character in another outfit | `sprites/<look>/<emotion>.webp`, with `"look": "<look>"` on that scene's `cast` entry |

`.png` and `.jpg` work too. A character's sprites are named after the emotions (`neutral`, `happy`, `shy`, `surprised`, `sad`, `angry`,
`thinking`), and `neutral` alone is enough: a missing emotion shows `neutral`. `neutral-blink` and `neutral-talk1` to `-talk3` make her blink and
talk. A character with no sprites of the story's own is drawn with the [picture pack](../../docs/frame-packs.md) named in its `pack` line, and
shown by name when you do not have that pack. Sprites in the story's folder are only the story's: they never show up among the companion's looks.
