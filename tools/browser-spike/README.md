# Browser spike (phase 0 of docs/browser-plan.md)

A throwaway program, not part of the app: do ChatGPT, Grok Imagine and Gemini accept a browser built from Electron, driven from inside it?
No debugging port, no changed user agent, no patches. A sign-in refusal or an "are you human" check stops the run and is recorded.

**Before running it on a real site:** automating a site may break its terms, and the account at risk is yours. `run` uploads the picture
and sends the prompt, and counts against the account's allowance.

All commands are run from the `app/` folder (that is where Electron is installed).

```bash
npx electron ../tools/browser-spike/main.cjs selftest
```

## Do this

1. Sign in by hand, one site at a time (`chatgpt`, `grok`, `gemini`). Nothing drives the window during sign-in. Close it when done.

```bash
npx electron ../tools/browser-spike/main.cjs signin chatgpt
```

2. For each site that signed in, one scripted drawing. Default picture: Risa (`packs/risa-dress/neutral.webp`); a path and a prompt can follow.

```bash
npx electron ../tools/browser-spike/main.cjs run chatgpt
```

3. Repeat step 2 on three different days.

4. A few ordinary sites, to see whether general browsing meets checks:

```bash
npx electron ../tools/browser-spike/main.cjs visit https://www.wikipedia.org
```

5. Read the results:

```bash
npx electron ../tools/browser-spike/main.cjs report
```

## Reading a result

| Outcome | Meaning |
| --- | --- |
| `ok` | the picture was saved; **open it** and check that it is the new picture, not the uploaded one |
| `signed-out`, `rejected` | not signed in, or the sign-in refused this browser |
| `challenge` | an "are you human" check |
| `refused` | the site answered with a limit or a refusal |
| `timeout`, `error` | a step did not find what it expected; look at the screenshot before blaming the site |

`probe chatgpt` lists the page's text fields and file inputs (attributes only) without typing or sending anything.

A `timeout` often means an outdated selector (`sites.cjs`; Gemini's are the least certain), which says nothing about whether the site
accepts the browser. The detection of checks and sign-outs is a heuristic on the page's words: if the window shows something else, the window is right.

## Where things are, and cleaning up

Sign-ins, pictures, screenshots and `results.jsonl` are in `~/.anaico-browser-spike` (`SPIKE_HOME` changes it), never in the repository.
Screenshots may show your account name. `forget` deletes the sign-ins; delete the folder to remove everything.
