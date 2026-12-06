// Driving one page from Electron's main process through webContents.debugger (no debugging port is opened).
// Real input events and CDP's file setter only; nothing is patched in the page and the user agent is left alone.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs in the page: what stands between us and the site, if anything. */
function inspect() {
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 40 && r.height > 20 && s.visibility !== "hidden" && s.display !== "none";
  };
  const text = (document.body?.innerText || "").slice(0, 20000);
  const challenge =
    /^just a moment/i.test(document.title) ||
    /verify (that )?you are (a )?human/i.test(text) ||
    [...document.querySelectorAll('iframe[src*="challenges.cloudflare.com"], iframe[src*="recaptcha/api2/bframe"], iframe[src*="hcaptcha.com"]')].some(visible);
  const rejected =
    (location.hostname === "accounts.google.com" && /rejected/.test(location.pathname)) ||
    /this browser or app may not be secure|temporarily limited your login/i.test(text);
  const signedOut = [...document.querySelectorAll("a, button")].some((e) => /^(log ?in|sign ?in)$/i.test((e.innerText || "").trim()) && visible(e));
  return { url: location.href, title: document.title, challenge, rejected, signedOut, text };
}

/** Runs in the page: how its text fields and file inputs are built, for updating selectors. Attributes only: no typed text, chats or names. */
function describe() {
  const line = (e) => {
    const attrs = ["id", "name", "type", "role", "aria-label", "placeholder", "data-testid", "contenteditable", "accept"]
      .filter((a) => e.hasAttribute(a))
      .map((a) => `${a}="${e.getAttribute(a).slice(0, 80)}"`);
    const r = e.getBoundingClientRect();
    return [e.tagName.toLowerCase(), ...attrs, e.closest("form") ? "in-form" : "", `${Math.round(r.width)}x${Math.round(r.height)}`].filter(Boolean).join(" ");
  };
  const fields = [...document.querySelectorAll("textarea, [contenteditable], [role=textbox], input[type=file]")];
  const composers = new Set(fields.map((e) => e.closest("form")).filter(Boolean));
  const buttons = [...composers].flatMap((f) => [...f.querySelectorAll("button")]);
  return [...fields, ...buttons].slice(0, 60).map(line);
}

const REFUSALS = /(out of images|limit reached|reached your[^.\n]{0,40}limit|try again later|unusual activity|temporarily limited|can(?:no|')t (?:create|generate))[^\n]{0,160}/i;

class Stop extends Error {
  constructor(outcome, detail) {
    super(detail);
    this.outcome = outcome;
  }
}

class Page {
  constructor(contents) {
    this.contents = contents;
    this.dbg = contents.debugger;
    if (!this.dbg.isAttached()) this.dbg.attach("1.3");
  }

  send(method, params) {
    return this.dbg.sendCommand(method, params);
  }

  async evaluate(fn, ...args) {
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "page script failed");
    return r.result.value;
  }

  /** Stops the run when the site asks for a person: nothing here ever answers a check or a sign-in. */
  async guard() {
    const s = await this.evaluate(inspect);
    if (s.rejected) throw new Stop("rejected", `the sign-in refused this browser (${s.url})`);
    if (s.challenge) throw new Stop("challenge", `a "are you human" check is on the page (${s.url})`);
    return s;
  }

  /** Polls `probe` until it returns something truthy. Navigations in between are not errors. */
  async until(what, probe, ms = 30_000, every = 500) {
    const end = Date.now() + ms;
    let last = null;
    while (Date.now() < end) {
      try {
        await this.guard();
        const got = await probe();
        if (got) return got;
      } catch (err) {
        if (err instanceof Stop) throw err;
        last = err;
      }
      await sleep(every);
    }
    throw new Stop("timeout", `waited ${Math.round(ms / 1000)} s for ${what}${last ? ` (${last.message})` : ""}`);
  }

  /** The middle of the first visible element matching the selector, optionally with a name or text matching `name`. */
  find(selector, name) {
    return this.evaluate(
      (selector, source) => {
        const re = source ? new RegExp(source, "i") : null;
        for (const e of document.querySelectorAll(selector)) {
          if (re && !re.test((e.getAttribute("aria-label") || "") + "\n" + (e.innerText || "").trim())) continue;
          e.scrollIntoView({ block: "center", inline: "center" });
          const r = e.getBoundingClientRect();
          if (r.width > 1 && r.height > 1) return { x: r.x + r.width / 2, y: r.y + r.height / 2, checked: e.getAttribute("aria-checked") };
        }
        return null;
      },
      selector,
      name ? name.source : null,
    );
  }

  async clickAt({ x, y }) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    await sleep(300);
  }

  async click(what, selector, name, ms) {
    await this.clickAt(await this.until(what, () => this.find(selector, name), ms));
  }

  async type(text) {
    await this.send("Input.insertText", { text });
    await sleep(300);
  }

  async enter() {
    const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...key, text: "\r" });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  }

  /** Puts a file into the first file input that one of the selectors matches. */
  async upload(file, selectors, ms = 20_000) {
    const objectId = await this.until(
      "a file input",
      async () => {
        const r = await this.send("Runtime.evaluate", { expression: `${JSON.stringify(selectors)}.map((s) => document.querySelector(s)).find(Boolean) || null` });
        return r.result.objectId;
      },
      ms,
    );
    await this.send("DOM.setFileInputFiles", { files: [file], objectId });
    await sleep(2500);
  }

  /** The words on the page that were not there before and read like a refusal or a limit. */
  async refusal(before) {
    const now = (await this.evaluate(inspect)).text;
    const fresh = now.split("\n").filter((line) => !before.includes(line)).join("\n");
    return REFUSALS.exec(fresh)?.[0] ?? null;
  }

  images() {
    return this.evaluate(() => [...document.images].map((i) => i.src));
  }

  /** The bytes of a picture the page shows, as a Buffer: fetched by the page, else by the profile's own session. */
  async read(src) {
    try {
      const b64 = await this.evaluate(async (src) => {
        const blob = await (await fetch(src)).blob();
        return await new Promise((done) => {
          const f = new FileReader();
          f.onload = () => done(String(f.result).split(",")[1]);
          f.readAsDataURL(blob);
        });
      }, src);
      return Buffer.from(b64, "base64");
    } catch {
      const res = await this.contents.session.fetch(src);
      if (!res.ok) throw new Error(`the picture could not be read (${res.status})`);
      return Buffer.from(await res.arrayBuffer());
    }
  }

  async screenshot() {
    const r = await this.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(r.data, "base64");
  }
}

module.exports = { Page, Stop, describe, inspect, sleep, REFUSALS };
