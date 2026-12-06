// Phase 0 of docs/browser-plan.md: a throwaway Electron program, not part of the app, that answers whether the image sites accept a built-in
// browser. See README.md next to this file. It keeps its sign-ins and results outside the repository (~/.anaico-browser-spike).
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Page, Stop, describe, inspect, sleep } = require("./page.cjs");
const { SITES } = require("./sites.cjs");

const args = process.argv.slice(process.defaultApp ? 2 : 1);
const [command = "help", ...rest] = args;
const selftest = command === "selftest";

const home = selftest ? fs.mkdtempSync(path.join(os.tmpdir(), "browser-spike-test-")) : process.env.SPIKE_HOME || path.join(os.homedir(), ".anaico-browser-spike");
const out = path.join(home, "out");
const resultsFile = path.join(out, "results.jsonl");
fs.mkdirSync(out, { recursive: true });
app.setPath("userData", path.join(home, "profile"));

const DEFAULT_PICTURE = path.join(__dirname, "..", "..", "packs", "risa-dress", "neutral.webp");
const DEFAULT_PROMPT = "Add a red scarf around her neck. Keep everything else exactly as it is.";

const USAGE = `Usage (from the app/ folder): npx electron ../tools/browser-spike/main.cjs <command>
  signin <chatgpt|grok|gemini>            open the site; you sign in by hand, then close the window
  run <chatgpt|grok|gemini> [picture] [prompt]
                                          one scripted upload, prompt, wait, download (uses your account's allowance)
  probe <chatgpt|grok|gemini>             open the signed-in page and list its fields; types and sends nothing
  visit <https address>                   load an ordinary site and note whether it shows a check
  report                                  what happened so far
  forget                                  delete the sign-ins
  selftest                                check the script against local stand-in pages
`;

function openWindow(show = true) {
  const win = new BrowserWindow({
    show,
    width: 1280,
    height: 900,
    title: "Browser spike",
    // No preload and no Node in the page: a site gets a plain sandboxed window. The user agent is deliberately left as Electron's own.
    webPreferences: { partition: "persist:spike", sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const session = win.webContents.session;
  session.setPermissionRequestHandler((wc, permission, callback) => callback(permission === "clipboard-sanitized-write"));
  // Sign-in pop-ups open as windows of the same profile.
  win.webContents.setWindowOpenHandler(({ url }) => (/^(https:|about:blank)/.test(url) ? { action: "allow" } : { action: "deny" }));
  return win;
}

const record = (entry) => fs.appendFileSync(resultsFile, JSON.stringify({ at: new Date().toISOString(), electron: process.versions.electron, ...entry }) + "\n");
const address = (url) => url.split(/[?#]/)[0]; // sign-in addresses carry tokens in the query

const closed = (win) => new Promise((resolve) => (win.isDestroyed() ? resolve() : win.once("closed", resolve)));

/** No debugger is attached here: the earlier spike found sites refusing a sign-in in a window that was being driven. */
async function signin(name) {
  const win = openWindow();
  let last = null;
  let looking = false;
  const look = setInterval(async () => {
    // executeJavaScript on a loading page waits for the load to finish, so asking again would only pile up waiters.
    if (looking || win.isDestroyed() || win.webContents.isLoading()) return;
    looking = true;
    last = await win.webContents.executeJavaScript(`(${inspect})()`).catch(() => last);
    looking = false;
  }, 1500);
  await win.loadURL(SITES[name].url).catch(() => {});
  console.log(`Sign in to ${name} in the window, then close it. (Gemini or "Continue with Google": note whether Google refuses.)`);
  await closed(win);
  clearInterval(look);
  const outcome = !last ? "unknown" : last.rejected ? "rejected" : last.challenge ? "challenge" : last.signedOut ? "signed-out" : "ok";
  record({ command: "signin", site: name, outcome, detail: last ? address(last.url) : "" });
  console.log(`Last seen: ${outcome}. If that is not what you saw, trust your eyes and tell me.`);
}

function downloader(contents) {
  return (trigger) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Stop("timeout", "no download started within 60 s")), 60_000);
      contents.session.once("will-download", (event, item) => {
        const target = path.join(out, `download-${Date.now()}`);
        item.setSavePath(target);
        item.once("done", (e, state) => {
          clearTimeout(timer);
          if (state !== "completed") return reject(new Error(`download ${state}`));
          const bytes = fs.readFileSync(target);
          fs.rmSync(target);
          resolve(bytes);
        });
      });
      trigger().catch(reject);
    });
}

const kind = (b) => (b[0] === 0x89 ? "png" : b[0] === 0xff ? "jpg" : b.subarray(8, 12).toString() === "WEBP" ? "webp" : b.subarray(0, 4).toString() === "<svg" ? "svg" : "bin");

async function run(name, { file, prompt, url, show = true }) {
  const site = SITES[name];
  const win = openWindow(show);
  const steps = [];
  const stamp = `${name}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  let page = null;
  let result;
  try {
    await win.loadURL(url ?? site.url).catch(() => {}); // a redirect can reject the load; the first step looks at what is there
    page = new Page(win.webContents);
    const step = async (label, fn) => {
      const start = Date.now();
      try {
        const value = await fn();
        steps.push({ label, ok: true, ms: Date.now() - start });
        if (show) console.log(`  ${label}: ok (${((Date.now() - start) / 1000).toFixed(1)} s)`);
        return value;
      } catch (err) {
        steps.push({ label, ok: false, ms: Date.now() - start });
        throw err;
      }
    };
    const bytes = await site.run({ page, step, file, prompt, download: downloader(win.webContents) });
    const saved = path.join(out, `${stamp}.${kind(bytes)}`);
    fs.writeFileSync(saved, bytes);
    result = { outcome: "ok", detail: saved, bytes: bytes.length };
  } catch (err) {
    result = { outcome: err instanceof Stop ? err.outcome : "error", detail: String(err.message).slice(0, 400) };
    result.fields = await page?.evaluate(describe).catch(() => undefined);
    const shot = await page?.screenshot().catch(() => null);
    if (shot) fs.writeFileSync((result.screenshot = path.join(out, `${stamp}.png`)), shot);
  }
  record({ command: "run", site: name, steps, ...result });
  return { win, result };
}

async function probe(name) {
  const win = openWindow();
  await win.loadURL(SITES[name].url).catch(() => {});
  await sleep(10_000); // let the page finish building itself
  const fields = await win.webContents.executeJavaScript(`(${describe})()`);
  record({ command: "probe", site: name, outcome: "ok", fields });
  console.log(fields.join("\n") || "No text fields or file inputs found.");
  win.destroy();
}

async function visit(url) {
  const win = openWindow();
  const loaded = await win.loadURL(url).then(() => true, () => false);
  await sleep(6000);
  const s = await win.webContents.executeJavaScript(`(${inspect})()`).catch(() => null);
  const outcome = !s ? (loaded ? "unknown" : "error") : s.rejected ? "rejected" : s.challenge ? "challenge" : "ok";
  record({ command: "visit", site: new URL(url).hostname, outcome, detail: s?.title.slice(0, 100) ?? "" });
  console.log(`${url}: ${outcome}. Close the window when you have looked.`);
  await closed(win);
}

function report() {
  if (!fs.existsSync(resultsFile)) return console.log("Nothing recorded yet.");
  const all = fs.readFileSync(resultsFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  for (const r of all) {
    const failed = r.steps?.find((s) => !s.ok)?.label;
    console.log(`${r.at.slice(0, 16)}  ${r.command.padEnd(6)} ${r.site.padEnd(10)} ${r.outcome}${failed ? ` at "${failed}"` : ""}  ${r.detail ?? ""}`);
  }
  console.log("");
  for (const name of Object.keys(SITES)) {
    const runs = all.filter((r) => r.command === "run" && r.site === name);
    const days = new Set(runs.filter((r) => r.outcome === "ok").map((r) => r.at.slice(0, 10)));
    console.log(`${name}: ${runs.filter((r) => r.outcome === "ok").length} of ${runs.length} runs ok, on ${days.size} of the 3 days wanted`);
  }
}

async function test() {
  const assert = require("node:assert");
  const { serve, PICTURE } = require("./fake.cjs");
  const { server, origin } = await serve();
  const file = path.join(home, "in.png");
  fs.writeFileSync(file, "x");
  let failures = 0;
  const check = async (label, site, route, expected) => {
    const { win, result } = await run(site, { file, prompt: "a test", url: origin + route, show: false });
    try {
      assert.strictEqual(result.outcome, expected, result.detail);
      if (expected === "ok") assert.deepStrictEqual(fs.readFileSync(result.detail), PICTURE);
      console.log(`pass  ${label}`);
    } catch (err) {
      failures++;
      console.log(`FAIL  ${label}: ${err.message}`);
    }
    win.destroy();
  };
  await check("chatgpt steps", "chatgpt", "/chatgpt", "ok");
  await check("grok steps", "grok", "/grok", "ok");
  await check("gemini steps (file download)", "gemini", "/gemini", "ok");
  await check("a human check stops the run", "chatgpt", "/challenge", "challenge");
  await check("a used-up allowance is reported", "chatgpt", "/refusal", "refused");
  server.close();
  fs.rmSync(out, { recursive: true, force: true });
  return failures ? 1 : 0;
}

async function main() {
  const [first, second, third] = rest;
  if (command === "selftest") return test();
  if (command === "report") return report();
  if (command === "forget") {
    const win = openWindow(false);
    await win.webContents.session.clearStorageData();
    await win.webContents.session.clearCache();
    return console.log("Sign-ins and site data deleted.");
  }
  if (command === "visit" && /^https:\/\//.test(first ?? "")) return visit(first);
  if (command === "probe" && SITES[first]) return probe(first);
  if ((command === "signin" || command === "run") && SITES[first]) {
    if (command === "signin") return signin(first);
    const file = path.resolve(second ?? DEFAULT_PICTURE);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return (console.log(`No such picture: ${file}`), 1);
    console.log(`Drawing one picture on ${first}. This sends ${path.basename(file)} and the prompt to the site. Leave the window alone.`);
    const { win, result } = await run(first, { file, prompt: third ?? DEFAULT_PROMPT });
    console.log(`${result.outcome}: ${result.detail}${result.screenshot ? `\nScreenshot: ${result.screenshot}` : ""}`);
    if (result.outcome !== "ok") {
      console.log("The window stays open so you can look. Close it to finish.");
      await closed(win);
    }
    return;
  }
  console.log(USAGE);
}

// Windows closing must not quit the program before the result is written.
app.on("window-all-closed", () => {});
app.whenReady()
  .then(main)
  .then((code) => app.exit(code ?? 0))
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
