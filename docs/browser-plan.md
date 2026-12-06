# A built-in browser: plan (proposal, nothing built)

Goal: she can browse the web for the user and do tasks there, including drawing pictures on web tools
(ChatGPT, Gemini, Grok Imagine), in a browser the user can watch and take over.

## What exists today

- `/chrome on` (work mode, Claude Code only) drives the user's own Chrome through the Claude in Chrome extension.
- The studio's website makers use the same route (`src/studio/chrome-backend.ts`).
- A script-driven Chrome over a debugging port was tried and dropped (`docs/pack-studio.md`): sign-ins were refused and Cloudflare's check looped.

A built-in browser adds: no extension, a profile separate from the user's own, and a route for the other brains.

## Risks to the image-site goal

| Risk | What is known | Confidence |
| --- | --- | --- |
| Google sign-in | Many Electron projects report "This browser or app may not be secure". Google's OAuth policy forbids authorization in embedded user-agents the developer controls. Gemini, and "Continue with Google" accounts elsewhere, may not work. | Likely; not tried here |
| Cloudflare checks | One [repro](https://github.com/akriaueno/electron-turnstile-repro) (Electron 41) passes Turnstile with the untouched user agent and loops with a rewritten one. Whether ChatGPT or Grok accept an agent-driven Electron window is unknown. | Unknown |
| Site terms | OpenAI's terms forbid automatically extracting output; xAI's acceptable use policy forbids bots. The user's account is what is at risk. | Read from search results only; read the live pages before shipping |

Rule: no user-agent spoofing, no fingerprint patches, no solving of checks. A site that refuses stays refused, and the
by-hand maker or an API is the route.

## Design

- **Where:** the Electron shell. A second window first (`persist:agent-browser` partition, sandboxed, no preload); a pane
  beside her (`WebContentsView`) later. `npm start` without the shell has no built-in browser.
- **Driving:** `webContents.debugger` in the main process. No debugging port is opened.
- **Shell to server:** an IPC channel on the child the shell already spawns (add `"ipc"` to `stdio`, also on the restart path).
  A server the shell did not start has no browser, and says so.
- **Tools** (one set for all brains): `open`, `read` (accessibility tree with element refs), `click`, `type`, `key`,
  `scroll`, `screenshot`, `upload` (from the task's folder only), `download` (into it only), `ask_user` (hand over for sign-in or a check).

| Brain | How it gets the tools | To verify |
| --- | --- | --- |
| Claude Code | an MCP server of the app's own via `--mcp-config`; `--strict-mcp-config` stays | calls reach the approval card |
| Cursor | `mcpServers` in ACP `session/new` and `session/load` (empty today) | that it honours them; `approvalMode: unrestricted` skips cards |
| opencode | the same, plus its permission config | that it honours them |
| Ollama | native tools in `ollama-tools.ts` | which local models can finish a multi-step page task; screenshots need a vision model |

## Safety (enforced by the app, not left to the brain)

- Off at every start, `/browser on`, work mode only, never from a phone, memory only.
- **Never loopback or private addresses**, checked on every navigation, redirect and subresource. Without this she could
  open the app's own page and press Allow on her own cards. Also only `http`/`https`, and DNS answers are checked.
- Approval per site for the session (reading and clicking). A card each time for upload and download. For send, buy,
  delete and publish the app cannot reliably tell from a click, so the default stays a card per click or typed text, and
  "allow this site" is the user's explicit loosening.
- No typing into password or payment fields; the user takes over. No permissions (camera, location, notifications) for any site.
- Page text is data. It reaches the brain marked as such; work mode already blocks `[remember]` and `[persona]`.
- The window shows the address and a Stop button, and has "Forget all sign-ins".
- MCP endpoint, if HTTP: loopback, a random token per start, refused without it.

## Phases

0. **Spike (decides the rest).** A throwaway Electron script, not in the app. The user signs in by hand to ChatGPT, Gemini and
   Grok; then one scripted upload, prompt, wait, download on each that signed in, repeated on three different days.
   Record sign-in, challenges, refusals. Also load a few ordinary sites.
   The script is `tools/browser-spike/` (its README says how to run it); its self-test passes on stand-in pages, no real site has been tried.
1. The window for the user only: profile, address bar, network guard, downloads folder, tests for the guard.
2. Tools and approvals for Claude Code.
3. opencode and Cursor, then Ollama.
4. A `built-in` studio maker per site that passed phase 0, with the same card as the Chrome makers.

If phase 0 fails on the image sites, phases 1 to 3 are still worth it for ordinary browsing; phase 4 is dropped.
