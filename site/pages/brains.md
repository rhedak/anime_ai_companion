---
description: The brains she can run on (Claude Code, Grok Build (previously Cursor), opencode, Antigravity, Ollama), what each can do, and how to switch.
---

# Brains

The brain is the model that answers you. Pick it from the **Brain** menu under the message box, or start with
`COMPANION_PROVIDER`. Switching brains starts a new conversation, because they do not share memory. The same
persona and the same tags drive her face whichever brain you choose.

| | Claude Code | Grok Build (previously Cursor) | opencode | Antigravity | Ollama |
| --- | --- | --- | --- | --- | --- |
| Where the model runs | Anthropic | Grok Build (previously Cursor) | whatever your opencode uses | Google (`agy acp`) | your own machine |
| Chat | yes | yes (read-only) | yes (no tools) | yes (no tools) | yes |
| [Work mode](work-mode.html) | yes | yes | yes | yes | experimental, only for models that report tool support |
| Approval modes | Ask, Plan, Accept edits, Auto | Ask, Plan, Run everything | Ask, Plan, Run everything | Ask, Plan, Run everything | Ask, Plan, Run everything |
| Sign in once with | `claude` | `cursor-agent login` | `opencode auth login` | `agy` | nothing |

## With no brain installed

If none of the brains is installed, she does not fail at your first message: she runs a small built-in script (the same one the
[browser demo](demo/) uses) and says so when you open the page. It can change her hair, eyes and clothes, become one of the starting
characters, show a mood, wave and run through her animations (`/show`), but it cannot hold a conversation or use work mode. Her first message
tells you how to get a real brain; [opencode](https://opencode.ai) is the easiest, free and without an account
(`npm install -g opencode-ai`, then restart the app). On Windows, macOS and Linux (x64 and arm64) the page also offers to do it for you: a card asks first, says it will download
opencode from npm's package registry (about 95 to 115 MB, a fixed version that is checked against a known checksum) into the app's own folder, and fetches nothing until
you press **Install opencode**; it then switches her to it. That copy keeps its files apart from any other OpenCode on your computer. Installing one is enough: choose it in the **Brain** menu or restart, and the next
conversation is a real one. On a first start the app uses whichever brain it finds, in the order Claude Code, opencode, Grok Build (previously Cursor), Antigravity, a running
Ollama; a brain you chose yourself that has gone missing is not swapped for another one.

## Which opencode the app uses

The app was made for one opencode version (**2.6.7** at the time of writing; the card and `/doctor` name the current one). The one-click install (the card, or **`/install-opencode`**, which works wherever you are, with any other opencode installed or not) downloads exactly that release
from `registry.npmjs.org`, checks it against a checksum the app knows, and keeps it in the app's own data folder, in `tools/opencode-<version>/` (on Windows
`%APPDATA%\Anime AI Companion\data\tools\opencode-2.6.7\` for the desktop app; `~/Library/Application Support/Anime AI Companion/data/tools/…` on a Mac; `~/.config/Anime AI Companion/data/tools/…` on Linux). It never touches your PATH or an opencode you installed yourself.

The app picks the program in this order: **`OPENCODE_BIN`** (your own choice, if you set it), then **this copy**, then any `opencode` on the PATH. So once the pinned copy is there it is used even if you have another one, and `npm install -g opencode-ai` (which gets the newest release, not the pinned one) is only the fallback. **`/doctor`** says which one is in use, its version and where it is. An opencode you installed yourself is used as it is, whether it is a 1.x or a 2.x release.

To install it by hand, download the package for your system from npm (the package names are in `src/install-opencode.ts`; `/install-opencode` prints the link for your computer), unpack it into that folder so that `bin/opencode` (`bin\opencode.exe` on Windows) is inside, and restart the app. A copy put there by hand is not checked against the checksum.

## Claude Code

The default. A long-lived `claude -p` process on your machine, using your own login. Chat uses a small, quick model
(`COMPANION_MODEL`, default `haiku`) and work mode a stronger one (`COMPANION_WORK_MODEL`, default `sonnet`). Work
mode counts against your plan limits faster than chatting does. The bar in work mode shows
`claude --resume <session id>`, so you can continue the same conversation in a terminal; only one side should write
at a time.

## Grok Build (previously Cursor)

Pick **Grok Build (previously Cursor)** and she is driven by `cursor-agent` (Composer, Grok, or any model your account lists). Sign in once
with `cursor-agent login`, or set `CURSOR_API_KEY`. Start the companion from Terminal on this Mac, or from the desktop
app: started from an SSH session, Grok Build (previously Cursor) reports a locked login keychain even when Keychain Access shows it unlocked,
and restarting from the page keeps that session. The conversation goes to Grok Build (previously Cursor); files stay on this machine.
Chat mode is read-only. Work mode asks with the same approval card as Claude, and the permissions menu adds **Run
everything** (`cursor-agent --force`): tools run without a card, a deny rule still blocks, and the choice resets to
Ask every time the server starts. If Grok Build's own CLI is set to run without asking (`"approvalMode": "unrestricted"`
in `~/.cursor/cli-config.json`), this app starts in Run everything too and says so. Auto and Accept edits stay Claude
Code modes.

## opencode

Pick **opencode** and she is driven by `opencode acp`, signed into whichever models your opencode install already
knows (choose one in the menu; until you do, the app uses opencode's free Big Pickle). Sign in once with `opencode auth login`. Chat mode has
no tools: opencode is told to ask about every tool, and the app refuses each request without showing a card. Work
mode asks with the approval card. The menu offers **Ask**, **Plan** and **Run everything**, which lets every tool
run without a card and resets to Ask at every start. Every start is isolated: your project's own `opencode.json`,
plugins and MCP servers stay unloaded. Both the 1.x and 2.x command-line releases work: the app reads the installed
version once and passes only the flags that release takes.

## Antigravity

Pick **Antigravity** and she is driven by Google's `agy acp`, your own local Antigravity install and sign-in (run `agy` once in a
terminal to sign in; `ANTIGRAVITY_BIN` names the program if it is not on the PATH). The app starts it unmodified and speaks the same Agent Client
Protocol as Grok Build (previously Cursor) and opencode. The models are the ones your Antigravity lists; choose one in the menu, or `COMPANION_ANTIGRAVITY_MODEL`.
Chat mode has no tools. Work mode asks with the approval card, and the menu offers **Ask**, **Plan** and **Run everything** (tools run without a card; it resets to Ask at every start). Auto and Accept
edits stay Claude Code modes. It is new, and `/doctor` tells you whether `agy` is found.

## Ollama

Pick **Ollama (local)** and she is powered by a model on your own machine: nothing leaves it at all. Install
[Ollama](https://ollama.com), run `ollama pull llama3.2` (or any chat model), and choose the model in the menu.
Small models follow the tag protocol less reliably, so her expressions may be less consistent. Chat never uses tools.

The [browser demo](demo/) can use your Ollama too (**Chat with a model…**, then *Connect to Ollama*). Ollama refuses other websites by default, so
allow this one and restart it: `OLLAMA_ORIGINS=https://rhedak.github.io ollama serve` (the Ollama app needs that variable set in its environment).
The page talks straight to Ollama on your computer; nothing goes anywhere else, and the demo only chats (no tools). The app gives you the rest.

You can also start with it: `COMPANION_PROVIDER=ollama npm start` uses the first model you have installed, and
`COMPANION_PROVIDER=ollama OLLAMA_MODEL=llama3.2 npm start` names one.

**Use a model of about 3B or bigger** (`llama3.2`, `qwen2.5:3b` or `qwen2.5:7b`, for example). A very small one such as `qwen2.5:0.5b` chats,
but it does not reliably write her `[emotion:...]` and `[avatar ...]` tags: her face then stays flat, and asking her to change her hair or her
clothes does nothing, however it is worded.

For Ollama and opencode there is a safety net for the clearest requests. When you ask for a look change the built-in script understands ("make your hair mint green"), or say "let's go swimming" for an activity she has, and her answer carries no tag, the app makes the change itself, says so, and tells her on her next message. It does nothing when her answer says no, when you only ask a question, or in work mode. Claude Code and Grok Build (previously Cursor) write their tags and are not second-guessed.

**Work mode with a local model is experimental, and the quality is your responsibility.** If Ollama reports that the
model supports tool calls (a recent Qwen or Llama, for example; `ollama show <model>` lists its capabilities), the **Work** button
works with it. She can then read files, search, run a command, create a file and edit one in your project folder, and — in the desktop app — drive the [built-in browser](work-mode.html#the-built-in-browser) (models that also report `vision` get `browser_screenshot` too; non-vision models still have `browser_read`). How well a local model
uses tools depends entirely on the model and its size: small or older ones call tools badly (wrong arguments, loops, or text
that only looks like a tool call), and any model can propose a wrong or harmful command or edit with full confidence. Every
command, file write and edit waits for your approval and shows exactly what it will do, so reading the card is your job.
The menu also has **Run everything**, for people who accept that risk: every command, write and edit then runs without a card and the
app checks none of them. It is off at every start, is not saved, can only be chosen at the computer (a phone has to be
allowed to ask), and **Plan** offers reading and searching only. Reading and searching inside the project are pre-approved, like for
the other brains. Nothing outside the project folder can be read or
written through her tools, but an approved `bash` command can do anything your user can. The app does not test, rate or vouch
for any local model: work done through one is at your own risk, so keep the project under git and check the result. She stops
after 36 tool steps in one reply and shows a card with **Continue**; the **steps** menu in work mode changes the limit (12 to 150, remembered;
any number up to 500 as `ollamaSteps` in `data/settings.json`). Ollama's default context window is small, so tool work asks for 16384 tokens. In work mode the
**context** menu beside the model offers 32k, 64k and 128k, up to what the model was made for; it takes effect with your next
message and is remembered (`COMPANION_OLLAMA_CTX` fixes a size instead). A bigger window needs more memory and can be much
slower when the model no longer fits on the graphics card. If your Ollama is too old to report capabilities
and the model is not a known family, vouch for it with `COMPANION_OLLAMA_TOOLS=<model name>` (or `all`).

## Using your Claude account

This project runs **on your own computer, with your own unmodified `claude` and your own login**. Please keep it
that way: do not host it as a service for other people, and do not build anything that collects, stores or relays
Claude credentials. Anthropic's terms do not allow routing other people's requests through a subscription (see the
[Claude Code legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance)). Plan limits
assume ordinary individual use, and a companion who chats all day uses them up faster than you might expect. If you
prefer an API key, Claude Code supports `ANTHROPIC_API_KEY`.
