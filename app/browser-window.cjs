// Built-in browser window for the Electron desktop shell.
// Runs web pages in a dedicated, sandboxed partition ("persist:agent-browser") with no preload,
// blocks loopback/private addresses on navigation/redirects/subresources, denies all site
// permissions, and drives pages through webContents.debugger (no remote debugging port).
"use strict";

const { app, WebContentsView, dialog, ipcMain, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
// The guard lives with the server's code (src/), because the server needs it too and an installed app has no app/ folder beside src/.
const appRoot = app.isPackaged ? path.join(process.resourcesPath, "anaico-app") : path.join(__dirname, "..");
const { checkUrl, checkUrlWithDns, sensitiveFieldReason } = require(path.join(appRoot, "src", "browser-guard.cjs"));

const PARTITION = "persist:agent-browser";
const BAR_HEIGHT = 44;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEY_CODES = {
  Enter: { keyCode: "Enter", char: "\r" },
  Tab: { keyCode: "Tab" },
  Escape: { keyCode: "Escape" },
  Backspace: { keyCode: "Backspace" },
  Delete: { keyCode: "Delete" },
  ArrowUp: { keyCode: "Up" },
  ArrowDown: { keyCode: "Down" },
  ArrowLeft: { keyCode: "Left" },
  ArrowRight: { keyCode: "Right" },
  PageUp: { keyCode: "PageUp" },
  PageDown: { keyCode: "PageDown" },
  Home: { keyCode: "Home" },
  End: { keyCode: "End" },
  Space: { keyCode: "Space", char: " " },
};

function sanitizeFilename(name) {
  const base = path.basename(String(name || "download")).replace(/[^\w.\-() ]+/g, "_").trim();
  return base || "download";
}

function uniquePath(dir, filename) {
  const safe = sanitizeFilename(filename);
  const ext = path.extname(safe);
  const stem = safe.slice(0, safe.length - ext.length) || "download";
  let candidate = path.join(dir, safe);
  for (let i = 1; fs.existsSync(candidate); i += 1) {
    candidate = path.join(dir, `${stem}-${i}${ext}`);
  }
  return candidate;
}

/**
 * Creates the built-in browser controller owned by the Electron main process.
 * Docks into the right side of the main companion window as two WebContentsViews (toolbar + page).
 *
 * @param {{ downloadsDir: string, getHostWindow: () => Electron.BaseWindow | null, onStopAgent: () => void, onPaneChange: (open: boolean) => void }} opts
 */
function createBuiltInBrowser(opts) {
  const downloadsDir = opts.downloadsDir;
  let barView = null;
  let pageView = null;
  let paneOpen = false;
  let sessionConfigured = false;
  let statusText = "";
  let firstLoad = null;
  let lastDownload = null;
  const downloadWaiters = [];

  function ensureDownloadsDir() {
    fs.mkdirSync(downloadsDir, { recursive: true });
  }

  function pushBarState() {
    if (!barView || barView.webContents.isDestroyed() || !pageView || pageView.webContents.isDestroyed()) return;
    const wc = pageView.webContents;
    barView.webContents.send("browser-bar:state", {
      url: wc.getURL() || "",
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      status: statusText,
    });
  }

  function setStatus(text) {
    statusText = text || "";
    pushBarState();
  }

  function configureSession() {
    if (sessionConfigured) return;
    sessionConfigured = true;
    const ses = session.fromPartition(PARTITION);

    // Deny all intrusive site permissions (camera, mic, geolocation, notifications, clipboard,
    // hardware, screen capture), while allowing non-intrusive storage-access checks that
    // cross-origin Google auth/upload endpoints rely on.
    const ALLOWED_CHECKS = new Set(["storage-access", "top-level-storage-access", "persistent-storage"]);
    ses.setPermissionRequestHandler((_wc, permission, callback) => callback(ALLOWED_CHECKS.has(permission)));
    ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_CHECKS.has(permission));

    // Enforce network guard on subresources without intercepting public HTTPS/WSS traffic
    // (intercepting all https://*/* forces every asset, font, and Service Worker fetch through
    // the Electron JS bridge and stalls heavy Google SPAs like gemini.google.com).
    // All http:/ws: subresources and local https:/wss: hosts are still checked here, and all
    // top-level http:/https: navigations/redirects are checked in openUrl/will-navigate/will-redirect.
    const hostCache = new Map();
    const hostFromUrl = (u) => {
      const m = /^(?:https?|wss?):\/\/([^/?#]+)/i.exec(u);
      return m ? m[1].toLowerCase() : null;
    };
    ses.webRequest.onBeforeRequest(
      {
        urls: [
          "http://*/*",
          "ws://*/*",
          "https://localhost/*",
          "https://*.localhost/*",
          "https://*.local/*",
          "https://*.internal/*",
          "https://127.0.0.1/*",
          "wss://localhost/*",
          "wss://127.0.0.1/*",
        ],
      },
      (details, callback) => {
        try {
          const isMain = details.resourceType === "mainFrame";
          const authority = hostFromUrl(details.url);
          if (authority && !isMain) {
            const cached = hostCache.get(authority);
            if (cached === true) return callback({});
            if (cached === false) return callback({ cancel: true });
          }
          const normalized = details.url.replace(/^ws(s?):/i, "http$1:");
          const check = checkUrl(normalized);
          if (authority && hostCache.size < 500) hostCache.set(authority, check.ok);
          if (!check.ok) {
            if (isMain) setStatus(`Blocked: ${check.reason}`);
            return callback({ cancel: true });
          }
          callback({});
        } catch {
          callback({ cancel: true });
        }
      },
    );

    // Save downloads only inside the dedicated downloads directory.
    ses.on("will-download", (_event, item) => {
      ensureDownloadsDir();
      const savePath = uniquePath(downloadsDir, item.getFilename());
      item.setSavePath(savePath);
      const url = item.getURL();
      item.once("done", (_ev, state) => {
        if (state === "completed") {
          const info = {
            filename: path.basename(savePath),
            path: savePath,
            bytes: item.getReceivedBytes(),
            url,
            finishedAt: Date.now(),
          };
          lastDownload = info;
          while (downloadWaiters.length > 0) downloadWaiters.shift()(info);
        }
      });
    });
  }

  function ensureViews() {
    if (barView && pageView && !pageView.webContents.isDestroyed()) return;
    configureSession();

    barView = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, "browser-toolbar-preload.cjs"),
      },
    });

    pageView = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });

    const wc = pageView.webContents;
    wc.on("will-navigate", (event, url) => {
      if (url === "about:blank") return;
      const check = checkUrl(url);
      if (!check.ok) {
        event.preventDefault();
        setStatus(`Blocked: ${check.reason}`);
      }
    });
    wc.on("will-redirect", (event, url) => {
      const check = checkUrl(url);
      if (!check.ok) {
        event.preventDefault();
        setStatus(`Blocked redirect: ${check.reason}`);
      }
    });
    wc.setWindowOpenHandler(({ url }) => {
      const check = checkUrl(url);
      if (check.ok) wc.loadURL(url).catch(() => {});
      else setStatus(`Blocked popup: ${check.reason}`);
      return { action: "deny" };
    });

    wc.on("did-start-loading", () => setStatus("Loading…"));
    wc.on("dom-ready", () => setStatus(""));
    wc.on("did-finish-load", () => setStatus(""));
    wc.on("did-stop-loading", () => setStatus(""));
    wc.on("did-navigate", pushBarState);
    wc.on("did-navigate-in-page", pushBarState);

    barView.webContents.loadFile(path.join(__dirname, "browser-toolbar.html"));
    firstLoad = wc.loadURL("about:blank").catch(() => {});
  }

  function showPane() {
    ensureViews();
    const changed = !paneOpen;
    paneOpen = true;
    opts.onPaneChange(true);
    if (changed) pushBarState();
  }

  function hidePane() {
    if (!paneOpen) return;
    paneOpen = false;
    opts.onPaneChange(false);
  }

  /** Runs a function in the page via mainFrame.executeJavaScript, with a one-shot CDP fallback if subframes keep the page in a loading state. */
  async function evaluate(fn, ...args) {
    ensureViews();
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const wc = pageView.webContents;
    let timer;
    try {
      return await Promise.race([
        wc.mainFrame.executeJavaScript(expression, true),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("__eval_timeout__")), 3500);
        }),
      ]);
    } catch (err) {
      if (err?.message !== "__eval_timeout__") throw err;
      const dbg = wc.debugger;
      const alreadyAttached = dbg.isAttached();
      if (!alreadyAttached) dbg.attach("1.3");
      try {
        const r = await dbg.sendCommand("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) {
          throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] || "page script failed");
        }
        return r.result.value;
      } finally {
        if (!alreadyAttached && dbg.isAttached()) dbg.detach();
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Native mouse click without attaching webContents.debugger. */
  function nativeClick(x, y) {
    const wc = pageView.webContents;
    const rx = Math.round(x);
    const ry = Math.round(y);
    wc.focus();
    wc.sendInputEvent({ type: "mouseMove", x: rx, y: ry });
    wc.sendInputEvent({ type: "mouseDown", x: rx, y: ry, button: "left", clickCount: 1 });
    wc.sendInputEvent({ type: "mouseUp", x: rx, y: ry, button: "left", clickCount: 1 });
  }

  /** Waits only if a main-frame document load is in progress (never stalls on SPA background XHR/media). */
  async function waitForMainFrame(timeoutMs = 4_000) {
    const wc = pageView.webContents;
    if (!wc.isLoadingMainFrame()) return;
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        wc.removeListener("dom-ready", done);
        wc.removeListener("did-finish-load", done);
        wc.removeListener("did-fail-load", done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      wc.once("dom-ready", done);
      wc.once("did-finish-load", done);
      wc.once("did-fail-load", done);
    });
  }

  async function openUrl(rawUrl) {
    const check = await checkUrlWithDns(rawUrl);
    if (!check.ok) throw new Error(`Refused to open URL: ${check.reason}`);
    showPane();
    const wc = pageView.webContents;
    // A new pane is still loading about:blank. Navigating now would let that load's end pass for this page's.
    await firstLoad;
    // Start navigation and resolve on dom-ready or loadURL completion (whichever comes first,
    // capped at 8s) so heavy SPAs like Gemini don't stall waiting for trailing iframes/beacons.
    const loadPromise = wc.loadURL(check.url.href).catch((err) => {
      if (!String(err?.message || err).includes("ERR_ABORTED")) throw err;
    });
    await new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        wc.removeListener("dom-ready", onReady);
        if (err) reject(err);
        else resolve();
      };
      const onReady = () => done();
      const timer = setTimeout(() => done(), 8_000);
      wc.once("dom-ready", onReady);
      loadPromise.then(() => done(), (err) => done(err));
    });
    const current = wc.getURL();
    if (current && current !== "about:blank") {
      // Only re-run DNS check if redirects landed us on a different hostname.
      let landedHost = "";
      try {
        landedHost = new URL(current).hostname.toLowerCase();
      } catch {}
      if (landedHost !== check.hostname) {
        const landed = await checkUrlWithDns(current);
        if (!landed.ok) {
          await wc.loadURL("about:blank");
          throw new Error(`Navigation landed on a blocked address: ${landed.reason}`);
        }
      }
    }
    pushBarState();
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async function readPage({ maxChars, maxElements, query } = {}) {
    ensureViews();
    const cap = Math.max(500, Math.min(40_000, Number(maxChars) || 12_000));
    const most = Math.max(1, Math.min(400, Number(maxElements) || 150));
    const needle = typeof query === "string" ? query.trim().toLowerCase() : "";
    return evaluate((limit, mostElements, q) => {
      const sym = Symbol.for("anaico.browserRefs");
      const refMap = new Map();
      globalThis[sym] = refMap;
      // An element keeps its ref for as long as it lives, so that a later look can say what changed.
      const idSym = Symbol.for("anaico.browserRefIds");
      const ids = globalThis[idSym] || (globalThis[idSym] = { of: new WeakMap(), next: 0 });

      const isVisible = (el) => {
        if (typeof el.checkVisibility === "function") {
          return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
        }
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        const s = getComputedStyle(el);
        return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
      };

      const selector = [
        "a[href]",
        "button",
        "input",
        "textarea",
        "select",
        "[role=button]",
        "[role=link]",
        "[role=textbox]",
        "[role=tab]",
        "[role=menuitem]",
        "[role=checkbox]",
        "[role=radio]",
        "[contenteditable=true]",
      ].join(", ");

      const elements = [];
      for (const el of document.querySelectorAll(selector)) {
        if (elements.length >= mostElements) break;
        if (!isVisible(el)) continue;
        if (!ids.of.has(el)) ids.of.set(el, ++ids.next);
        const ref = `e${ids.of.get(el)}`;
        refMap.set(ref, el);
        const tag = el.tagName.toLowerCase();
        const type = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : undefined;
        const role = el.getAttribute("role") || undefined;
        const label = (
          el.getAttribute("aria-label") ||
          el.getAttribute("title") ||
          (el.textContent || "").trim() ||
          el.getAttribute("placeholder") ||
          el.getAttribute("name") ||
          ""
        ).replace(/\s+/g, " ").slice(0, 120);
        const entry = { ref, tag };
        if (role) entry.role = role;
        if (type) entry.type = type;
        if (label) entry.label = label;
        if (tag === "a" && el.href) entry.href = el.href.slice(0, 200);
        if ((tag === "input" || tag === "textarea" || tag === "select") && type !== "password") {
          const val = String(el.value || "").slice(0, 120);
          if (val) entry.value = val;
        }
        if (el.disabled || el.getAttribute("aria-disabled") === "true") entry.disabled = true;
        if (q && ![entry.label, entry.tag, entry.role, entry.type, entry.value, entry.href].some((v) => String(v || "").toLowerCase().includes(q))) continue;
        elements.push(entry);
      }

      let text = (document.body?.innerText || "").replace(/\n{3,}/g, "\n\n");
      if (q) text = text.split("\n").filter((line) => line.toLowerCase().includes(q)).slice(0, 10).join("\n");
      return { url: location.href, title: document.title, text: text.slice(0, limit), elements };
    }, cap, most, needle);
  }

  async function resolveRefPoint(ref) {
    const info = await evaluate((id) => {
      const refMap = globalThis[Symbol.for("anaico.browserRefs")];
      const el = refMap ? refMap.get(id) : null;
      if (!el || !el.isConnected) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return null;
      return {
        x: r.x + r.width / 2,
        y: r.y + r.height / 2,
        field: {
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute("type") || "",
          autocomplete: el.getAttribute("autocomplete") || "",
          name: el.getAttribute("name") || "",
          id: el.id || "",
          ariaLabel: el.getAttribute("aria-label") || "",
          placeholder: el.getAttribute("placeholder") || "",
        },
      };
    }, ref);
    if (!info) throw new Error(`Element ${ref} is no longer on the page. Call browser_read again.`);
    return info;
  }

  async function clickTarget({ ref, x, y }) {
    showPane();
    let pt;
    if (ref) {
      pt = await resolveRefPoint(ref);
    } else if (typeof x === "number" && typeof y === "number") {
      pt = { x, y };
    } else {
      throw new Error("Provide either ref (from browser_read) or x and y coordinates.");
    }
    nativeClick(pt.x, pt.y);
    await sleep(400); // long enough for most pages to show what the click did
    await waitForMainFrame(4_000);
    pushBarState();
    const wc = pageView.webContents;
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async function typeText({ ref, text, submit }) {
    showPane();
    if (typeof text !== "string") throw new Error("text must be a string");
    if (ref) {
      const pt = await resolveRefPoint(ref);
      const reason = sensitiveFieldReason(pt.field);
      if (reason) {
        throw new Error(`Refused to type into ${reason}. Use browser_ask_user so the user can enter it themselves.`);
      }
      nativeClick(pt.x, pt.y);
      await sleep(100);
    } else {
      const active = await evaluate(() => {
        const el = document.activeElement;
        if (!el) return null;
        return {
          type: el.getAttribute("type") || "",
          autocomplete: el.getAttribute("autocomplete") || "",
          name: el.getAttribute("name") || "",
          id: el.id || "",
          ariaLabel: el.getAttribute("aria-label") || "",
          placeholder: el.getAttribute("placeholder") || "",
        };
      });
      const reason = sensitiveFieldReason(active);
      if (reason) {
        throw new Error(`Refused to type into ${reason}. Use browser_ask_user so the user can enter it themselves.`);
      }
    }
    const wc = pageView.webContents;
    wc.focus();
    await wc.insertText(text);
    await sleep(100);
    if (submit) {
      await pressKey({ key: "Enter" });
      await sleep(150);
      await waitForMainFrame(4_000);
    }
    pushBarState();
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async function pressKey({ key }) {
    showPane();
    const def = KEY_CODES[key];
    if (!def) {
      throw new Error(`Unsupported key "${key}". Supported: ${Object.keys(KEY_CODES).join(", ")}`);
    }
    const wc = pageView.webContents;
    wc.focus();
    wc.sendInputEvent({ type: "keyDown", keyCode: def.keyCode });
    if (def.char) wc.sendInputEvent({ type: "char", keyCode: def.char });
    wc.sendInputEvent({ type: "keyUp", keyCode: def.keyCode });
    await sleep(100);
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async function scrollPage({ direction = "down", amount = 600 }) {
    showPane();
    const px = Math.max(50, Math.min(5000, Number(amount) || 600));
    const pos = await evaluate(
      (dir, delta) => {
        if (dir === "top") window.scrollTo(0, 0);
        else if (dir === "bottom") window.scrollTo(0, document.documentElement.scrollHeight);
        else if (dir === "up") window.scrollBy(0, -delta);
        else window.scrollBy(0, delta);
        return { scrollY: Math.round(window.scrollY), maxScrollY: Math.max(0, document.documentElement.scrollHeight - window.innerHeight) };
      },
      direction,
      px,
    );
    return pos;
  }

  async function takeScreenshot() {
    showPane();
    const wc = pageView.webContents;
    let img;
    // A capture right after the pane opens or a page loads can fail once ("UnknownVizError").
    for (let attempt = 1; !img; attempt += 1) {
      try {
        img = await wc.capturePage();
      } catch (err) {
        if (attempt >= 5) throw new Error(`Could not take a screenshot (${err?.message || err}). The window may be hidden or minimised.`);
        console.error(`screenshot attempt ${attempt} failed: ${err?.message || err}`);
        await sleep(300);
      }
    }
    // One picture pixel per page pixel, so that a position read off it is the position browser_click takes.
    // (On a Retina screen the capture is twice the view's size.)
    const { width } = pageView.getBounds();
    const scaled = width > 0 && img.getSize().width !== width ? img.resize({ width, quality: "good" }) : img;
    const buf = scaled.toJPEG(75);
    return { data: buf.toString("base64"), mimeType: "image/jpeg", url: wc.getURL(), title: wc.getTitle() };
  }

  async function uploadFile({ ref, filePath }) {
    showPane();
    if (!filePath || !fs.existsSync(filePath)) throw new Error("File to upload does not exist.");
    const dbg = pageView.webContents.debugger;
    const alreadyAttached = dbg.isAttached();
    if (!alreadyAttached) dbg.attach("1.3");
    try {
      const expr = ref
        ? `(globalThis[Symbol.for("anaico.browserRefs")]?.get(${JSON.stringify(ref)}) || null)`
        : `document.querySelector('input[type="file"]')`;
      const r = await dbg.sendCommand("Runtime.evaluate", { expression: expr });
      const objectId = r.result?.objectId;
      if (!objectId) throw new Error(ref ? `File input ${ref} not found.` : "No file input found on the page.");
      await dbg.sendCommand("DOM.setFileInputFiles", { files: [filePath], objectId });
    } finally {
      if (!alreadyAttached && dbg.isAttached()) dbg.detach();
    }
    await sleep(300);
    return { uploaded: path.basename(filePath) };
  }

  async function waitOnPage({ seconds = 10, forText, forNewImage } = {}) {
    ensureViews();
    const maxMs = Math.max(1000, Math.min(45_000, Math.round((Number(seconds) || 10) * 1000)));
    const start = Date.now();
    const wc = pageView.webContents;

    if (forNewImage) {
      const getImages = () =>
        evaluate(() =>
          [...document.images]
            .filter((i) => i.complete && i.naturalWidth >= 200 && i.naturalHeight >= 200)
            .map((i) => i.currentSrc || i.src),
        );
      const before = new Set(await getImages());
      while (Date.now() - start < maxMs) {
        await sleep(500);
        const now = await getImages().catch(() => []);
        if (now.some((src) => !before.has(src))) {
          return { waitedMs: Date.now() - start, matched: "new-image", imageCount: now.length, url: wc.getURL(), title: wc.getTitle() };
        }
      }
      return { waitedMs: Date.now() - start, matched: "timeout", url: wc.getURL(), title: wc.getTitle() };
    }

    if (typeof forText === "string" && forText.trim()) {
      const needle = forText.trim().toLowerCase();
      while (Date.now() - start < maxMs) {
        const found = await evaluate((q) => (document.body?.innerText || "").toLowerCase().includes(q), needle).catch(() => false);
        if (found) {
          return { waitedMs: Date.now() - start, matched: "text", url: wc.getURL(), title: wc.getTitle() };
        }
        await sleep(500);
      }
      return { waitedMs: Date.now() - start, matched: "timeout", url: wc.getURL(), title: wc.getTitle() };
    }

    await sleep(Math.min(maxMs, 30_000));
    return { waitedMs: Date.now() - start, matched: "delay", url: wc.getURL(), title: wc.getTitle() };
  }

  async function waitForDownload({ waitMs = 15_000 }) {
    const recentWindow = 10_000;
    if (lastDownload && Date.now() - lastDownload.finishedAt < recentWindow) {
      const info = lastDownload;
      lastDownload = null;
      return info;
    }
    const timeout = Math.max(1000, Math.min(60_000, Number(waitMs) || 15_000));
    return new Promise((resolve, reject) => {
      let timer;
      const onDone = (info) => {
        clearTimeout(timer);
        lastDownload = null;
        resolve(info);
      };
      timer = setTimeout(() => {
        const idx = downloadWaiters.indexOf(onDone);
        if (idx !== -1) downloadWaiters.splice(idx, 1);
        reject(new Error(`No download completed within ${Math.round(timeout / 1000)} s.`));
      }, timeout);
      downloadWaiters.push(onDone);
    });
  }

  async function forgetAllSignIns() {
    configureSession();
    const ses = session.fromPartition(PARTITION);
    await ses.clearStorageData();
    await ses.clearCache();
    if (pageView && !pageView.webContents.isDestroyed()) {
      await pageView.webContents.loadURL("about:blank");
      pushBarState();
    }
    setStatus("Sign-ins cleared");
    return { ok: true };
  }

  // Toolbar IPC handlers
  ipcMain.on("browser-bar:back", () => {
    if (pageView && !pageView.webContents.isDestroyed() && pageView.webContents.navigationHistory.canGoBack()) {
      pageView.webContents.navigationHistory.goBack();
    }
  });
  ipcMain.on("browser-bar:forward", () => {
    if (pageView && !pageView.webContents.isDestroyed() && pageView.webContents.navigationHistory.canGoForward()) {
      pageView.webContents.navigationHistory.goForward();
    }
  });
  ipcMain.on("browser-bar:reload", () => {
    if (pageView && !pageView.webContents.isDestroyed()) pageView.webContents.reload();
  });
  ipcMain.on("browser-bar:navigate", (_ev, rawUrl) => {
    openUrl(rawUrl).catch((err) => setStatus(String(err.message || err)));
  });
  ipcMain.on("browser-bar:stop-agent", () => {
    setStatus("Stopping…");
    opts.onStopAgent();
  });
  ipcMain.on("browser-bar:forget", async () => {
    const host = opts.getHostWindow();
    const msgOpts = {
      type: "question",
      title: "Forget all sign-ins?",
      message: "Clear all cookies and site data in the built-in browser?",
      detail: "This signs you out of every site in the built-in browser. Your regular browser is not touched.",
      buttons: ["Forget all sign-ins", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    };
    const { response } = host && !host.isDestroyed() ? await dialog.showMessageBox(host, msgOpts) : await dialog.showMessageBox(msgOpts);
    if (response === 0) await forgetAllSignIns();
  });
  ipcMain.on("browser-bar:close", () => {
    hidePane();
  });

  async function handleRpc(method, params = {}) {
    switch (method) {
      case "open":
        return openUrl(params.url);
      case "read":
        return readPage(params);
      case "click":
        return clickTarget(params);
      case "type":
        return typeText(params);
      case "key":
        return pressKey(params);
      case "scroll":
        return scrollPage(params);
      case "screenshot":
        return takeScreenshot();
      case "upload":
        return uploadFile(params);
      case "download":
        return waitForDownload(params);
      case "wait":
        return waitOnPage(params);
      case "show":
        showPane();
        return { ok: true };
      case "hide":
        hidePane();
        return { ok: true };
      case "forget":
        return forgetAllSignIns();
      case "status": {
        const wc = pageView && !pageView.webContents.isDestroyed() ? pageView.webContents : null;
        return { open: paneOpen, url: wc ? wc.getURL() : "", title: wc ? wc.getTitle() : "" };
      }
      default:
        throw new Error(`Unknown browser method: ${method}`);
    }
  }

  function destroy() {
    paneOpen = false;
    if (barView && !barView.webContents.isDestroyed()) barView.webContents.close();
    if (pageView && !pageView.webContents.isDestroyed()) pageView.webContents.close();
    barView = null;
    pageView = null;
  }

  return {
    handleRpc,
    showWindow: showPane,
    hidePane,
    isOpen: () => paneOpen,
    getViews: () => ({ barView, pageView, barHeight: BAR_HEIGHT }),
    forgetAllSignIns,
    destroy,
  };
}

module.exports = { createBuiltInBrowser };
