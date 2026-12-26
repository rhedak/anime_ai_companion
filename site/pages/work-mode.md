---
description: Let her read and edit files and run commands in a project folder, with an approval card for everything that is not pre-approved.
---

# Work mode

Flip the **Work** switch, pick a project folder, and she can read and edit files and run commands there, like a
regular Claude Code session. She asks first.

![An approval card showing the exact change](assets/work.png)

## Asking from chat mode

She has no tools in chat mode. When a message there clearly asks for them ("open example.com", "fix the bug in my code",
"run the tests", "make a picture of a cat on Grok"), the app holds it and asks: switch to work mode and send it there, send it in chat as it is, or don't
send it. It never switches by itself. The browser question only appears in the desktop app.

## Approvals

Every action that is not pre-approved shows an **approval card** with the exact command or file change. Choose
*Allow once*, *Allow for this session*, or *Deny*; a denial is not retried. With a local (Ollama) model, *for this session* covers later file writes and edits in the project folder, but a shell command only as written. `Read`, `Grep` and `Glob` are
pre-approved (change that in `data/settings.json`).

The **Permissions** menu changes how approvals work. It resets to *Ask* every time the server starts (when Grok Build's
own CLI is set to run without asking, this app starts in **Run everything** instead and says so), and can be
changed at any time, even while a card is waiting. A phone can choose Run everything; Auto and Accept edits stay on
the computer.

| Mode | What it does | Brains |
| --- | --- | --- |
| **Ask** | every action that is not pre-approved shows a card (the default) | all with tools |
| **Plan** | she reads and proposes a plan; nothing changes until you approve it | all with tools |
| **Accept edits** | file edits no longer ask; commands still do | Claude Code |
| **Auto** | Claude Code's own classifier approves routine actions and blocks risky ones | Claude Code |
| **Everything** | every tool runs without a card, and she keeps going until done (the built-in browser still asks once per session) | Grok Build (previously Cursor), opencode, Antigravity, Ollama |

Approval cards also offer *Allow, and accept all edits* (for file edits) and *Allow, and switch to Auto*, like the
terminal's "yes, and don't ask again".

## Choosing the folder

**Work here** applies the folder you typed. Once she already works in that folder, the same button reads **Choose
folder…** and opens your system's folder dialog (macOS, or Linux with `zenity` or `kdialog`; elsewhere type the
path). The home folder and `/` cannot be chosen. On a phone the folder bar starts folded away to save room, and the
**−** and **+** buttons fold and unfold it on any screen. A phone sets the folder by typing its path (or `/work ~/project`);
the folder dialog stays on the computer.

`anaico` starts in work mode for the folder you ran it from. A server that is already running keeps its mode and
folder.

## Your own Claude Code setup

By default your own Claude Code setup is **not** loaded: a folder's `.claude/settings*.json` hooks and allow rules,
and your MCP servers do not apply, so opening an unfamiliar folder runs nothing of its own. Expand **Advanced** in the
workbar and tick **Use my Claude Code setup** (or type `/setup on`) to load them as in a terminal. Hooks run commands,
so it is off at every start.

### Skills

Your own user-level skills (`~/.claude/skills`) are **on by default** for Claude Code in work mode (with hooks kept off
via `--settings {"disableAllHooks":true}`), and your choice is saved in `data/settings.json`. You can turn them off
under **Advanced** → **Use my skills** or with `/skills off`. A folder's own skills stay off unless you turn on your
whole Claude Code setup above.

When she reaches for one of your skills while they are turned off, she asks before turning them on. A folder that has its
own skills says so once.

### Chrome

Under **Advanced**, **Use my Chrome** (or `/chrome on`) lets her drive your own Chrome through the
[Claude in Chrome](https://code.claude.com/docs/en/chrome) extension. It passes Claude Code's own `--chrome` and nothing
else, so your other MCP servers stay unloaded unless the whole setup above is on. The extension has to be installed
already and signed into the same Claude account. An API-key login keeps Chrome off even with the flag. Browser
actions use the same approvals as her other tools. It is off at every start, and a phone cannot turn it on.

### The built-in browser

In the desktop app, the built-in browser is ready automatically in work mode — no checkbox or `/browser on` needed first.
When she first uses it, a single approval card asks on your computer (**even when Run everything is on**); allowing it
for the session lets her browse freely until the app restarts or you run `/browser off`.

The browser docks into the right side of the app window (moving your companion behind the chat on the left) and keeps
its own profile apart from your Chrome (sign in by hand in it; `/browser forget` clears every sign-in). She can open
pages, read them, find things on them, click, type, scroll, take screenshots, wait for generated images to finish, upload files from your
work folder (`.webp` files are automatically converted to `.png` so web image tools accept them), and download files.
Once you have allowed it for the session, each action also tells her what changed on the page, and she can run several
actions in one go, so a task takes fewer replies.

- **Works with every brain:** Claude Code, Grok Build (previously Cursor), opencode, Antigravity, and tool-capable Ollama
  models (vision models also receive screenshots; non-vision models use `browser_read`).
- **Built-in guardrails:** refuses loopback and private addresses (so she cannot open this app's own page and answer her
  own cards), allows only `http` and `https`, blocks typing into password and payment fields (she calls you over with
  `browser_ask_user` instead), restricts uploads to the active work folder, denies camera/microphone/location/notification
  permissions, and cannot be enabled from a phone.
- **Controls:** `/browser show` and `/browser hide` (or the **File** menu / `✕` button) toggle the docked pane; `/browser off`
  disables it and revokes the session grant; `/browser forget` clears cookies and sign-ins.

Some sites refuse embedded browsers or forbid automated use in their terms: that is between you and the site.

**Skills that come with the app.** For some common tasks she can look up written steps before she starts, so that a small local model
has them too. The first is making or editing a picture on [Grok Imagine](https://grok.com/imagine) with your own account (ask for a
picture "on Grok"). It uses your Grok allowance, and a site's terms may not allow automated use. A small model may still miss a
step, so check what she made.

## Helpers running in the background

Claude Code can start helpers (subagents) that keep working after her reply ends. While any are running, a line above the
message box says **Waiting for N background agents to finish…** (hover it to see what each is doing), so a quiet chat is not
mistaken for a finished one. When a helper finishes and she answers on her own, that reply appears in the chat like any other.

## Local models

Work mode also works with an Ollama model that reports tool support. It is experimental and the quality is your
responsibility: read [the warning on the brains page](brains.html#ollama).

## Shell commands

A message starting with `!` runs in the project folder at once, without a card, because you typed it yourself. See
[Chatting with her](chatting.html#shell-commands-with).

## From the terminal

The bar under the header shows `claude --resume <session id>` with a copy button, so you can carry on the same
conversation in a terminal. Only one side should write at a time.
