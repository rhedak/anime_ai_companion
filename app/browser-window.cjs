// Built-in browser window for the Electron desktop shell.
// Runs web pages in a dedicated, sandboxed partition ("persist:agent-browser") with no preload,
// blocks loopback/private addresses on navigation/redirects/subresources, denies all site
// permissions, and drives pages through webContents.debugger (no remote debugging port).
"use strict";

const { BaseWindow, WebContentsView, dialog, ipcMain, session } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { checkUrl, checkUrlWithDns, sensitiveFieldReason } = require("./browser-guard.cjs");

const PARTITION = "persist:agent-browser";
const BAR_HEIGHT = 44;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEY_DEFS = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Delete: { key: "Delete", code: "Delete", keyCode: 46 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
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
 *
 * @param {{ downloadsDir: string, icon?: Electron.NativeImage, onStopAgent: () => void }} opts
 */
function createBuiltInBrowser(opts) {
  const downloadsDir = opts.downloadsDir;
  let win = null;
  let barView = null;
  let pageView = null;
  let sessionConfigured = false;
  let statusText = "";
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

    // Deny all site permissions (camera, microphone, geolocation, notifications, clipboard, etc.).
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);

    // Enforce network guard on every request (navigations, redirects, and subresources).
    ses.webRequest.onBeforeRequest((details, callback) => {
      if (details.url === "about:blank") return callback({});
      const isMain = details.resourceType === "mainFrame";
      const check = checkUrl(details.url, { allowSubresourceSchemes: !isMain });
      if (!check.ok) {
        if (isMain) setStatus(`Blocked: ${check.reason}`);
        return callback({ cancel: true });
      }
      callback({});
    });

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

  function layoutViews() {
    if (!win || win.isDestroyed() || !barView || !pageView) return;
    const [w, h] = win.getContentSize();
    barView.setBounds({ x: 0, y: 0, width: w, height: BAR_HEIGHT });
    pageView.setBounds({ x: 0, y: BAR_HEIGHT, width: w, height: Math.max(0, h - BAR_HEIGHT) });
  }

  function ensureWindow() {
    if (win && !win.isDestroyed()) return win;
    configureSession();

    win = new BaseWindow({
      width: 1120,
      height: 820,
      minWidth: 520,
      minHeight: 420,
      title: "Anime AI Companion — Browser",
      icon: opts.icon,
      backgroundColor: "#1b1b22",
      show: false,
    });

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
      },
    });

    win.contentView.addChildView(barView);
    win.contentView.addChildView(pageView);
    layoutViews();
    win.on("resize", layoutViews);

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
    wc.on("did-stop-loading", () => setStatus(""));
    wc.on("did-navigate", pushBarState);
    wc.on("did-navigate-in-page", pushBarState);
    wc.on("page-title-updated", (_ev, title) => {
      if (win && !win.isDestroyed()) {
        win.setTitle(title ? `${title} — Anime AI Companion Browser` : "Anime AI Companion — Browser");
      }
    });

    // Closing the browser window hides it so the profile stays ready until quit.
    win.on("close", (event) => {
      if (win && !win._forceClose) {
        event.preventDefault();
        win.hide();
      }
    });
    win.on("closed", () => {
      win = null;
      barView = null;
      pageView = null;
    });

    barView.webContents.loadFile(path.join(__dirname, "browser-toolbar.html"));
    wc.loadURL("about:blank");
    return win;
  }

  function showWindow() {
    const w = ensureWindow();
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  }

  function ensureDebugger() {
    ensureWindow();
    const dbg = pageView.webContents.debugger;
    if (!dbg.isAttached()) dbg.attach("1.3");
    return dbg;
  }

  async function cdp(method, params) {
    return ensureDebugger().sendCommand(method, params);
  }

  async function evaluate(fn, ...args) {
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const r = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] || "page script failed");
    }
    return r.result.value;
  }

  async function waitForLoad(timeoutMs = 25_000) {
    const wc = pageView.webContents;
    if (!wc.isLoading()) return;
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        wc.removeListener("did-stop-loading", done);
        wc.removeListener("did-fail-load", done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      wc.once("did-stop-loading", done);
      wc.once("did-fail-load", done);
    });
  }

  async function openUrl(rawUrl) {
    const check = await checkUrlWithDns(rawUrl);
    if (!check.ok) throw new Error(`Refused to open URL: ${check.reason}`);
    showWindow();
    const wc = pageView.webContents;
    try {
      await wc.loadURL(check.url.href);
    } catch (err) {
      // ERR_ABORTED (-3) is common on client-side redirects; check if we landed on a valid URL.
      if (!String(err?.message || err).includes("ERR_ABORTED")) throw err;
    }
    await waitForLoad();
    const current = wc.getURL();
    if (current && current !== "about:blank") {
      const landed = await checkUrlWithDns(current);
      if (!landed.ok) {
        await wc.loadURL("about:blank");
        throw new Error(`Navigation landed on a blocked address: ${landed.reason}`);
      }
    }
    pushBarState();
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async function readPage(maxChars = 12_000) {
    ensureWindow();
    const cap = Math.max(500, Math.min(40_000, Number(maxChars) || 12_000));
    return evaluate((limit) => {
      const sym = Symbol.for("anaico.browserRefs");
      const refMap = new Map();
      globalThis[sym] = refMap;

      const isVisible = (el) => {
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
      let n = 0;
      for (const el of document.querySelectorAll(selector)) {
        if (elements.length >= 150) break;
        if (!isVisible(el)) continue;
        const ref = `e${++n}`;
        refMap.set(ref, el);
        const tag = el.tagName.toLowerCase();
        const type = tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : undefined;
        const role = el.getAttribute("role") || undefined;
        const label = (
          el.getAttribute("aria-label") ||
          el.getAttribute("title") ||
          (el.innerText || "").trim() ||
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
        elements.push(entry);
      }

      const text = (document.body?.innerText || "").replace(/\n{3,}/g, "\n\n").slice(0, limit);
      return { url: location.href, title: document.title, text, elements };
    }, cap);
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
    showWindow();
    let pt;
    if (ref) {
      pt = await resolveRefPoint(ref);
    } else if (typeof x === "number" && typeof y === "number") {
      pt = { x, y };
    } else {
      throw new Error("Provide either ref (from browser_read) or x and y coordinates.");
    }
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    await sleep(300);
    await waitForLoad(10_000);
    pushBarState();
    const wc = pageView.webContents;
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async function typeText({ ref, text, submit }) {
    showWindow();
    if (typeof text !== "string") throw new Error("text must be a string");
    if (ref) {
      const pt = await resolveRefPoint(ref);
      const reason = sensitiveFieldReason(pt.field);
      if (reason) {
        throw new Error(`Refused to type into ${reason}. Use browser_ask_user so the user can enter it themselves.`);
      }
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
      await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
      await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
      await sleep(150);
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
    await cdp("Input.insertText", { text });
    await sleep(150);
    if (submit) {
      await pressKey({ key: "Enter" });
      await sleep(300);
      await waitForLoad(10_000);
    }
    pushBarState();
    const wc = pageView.webContents;
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async function pressKey({ key }) {
    showWindow();
    const def = KEY_DEFS[key];
    if (!def) {
      throw new Error(`Unsupported key "${key}". Supported: ${Object.keys(KEY_DEFS).join(", ")}`);
    }
    const base = {
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode,
    };
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", ...base, ...(def.text ? { text: def.text } : {}) });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    await sleep(150);
    const wc = pageView.webContents;
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async function scrollPage({ direction = "down", amount = 600 }) {
    showWindow();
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
    showWindow();
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    const wc = pageView.webContents;
    return { data: r.data, mimeType: "image/png", url: wc.getURL(), title: wc.getTitle() };
  }

  async function uploadFile({ ref, filePath }) {
    showWindow();
    if (!filePath || !fs.existsSync(filePath)) throw new Error("File to upload does not exist.");
    const expr = ref
      ? `(globalThis[Symbol.for("anaico.browserRefs")]?.get(${JSON.stringify(ref)}) || null)`
      : `document.querySelector('input[type="file"]')`;
    const r = await cdp("Runtime.evaluate", { expression: expr });
    const objectId = r.result?.objectId;
    if (!objectId) throw new Error(ref ? `File input ${ref} not found.` : "No file input found on the page.");
    await cdp("DOM.setFileInputFiles", { files: [filePath], objectId });
    await sleep(400);
    return { uploaded: path.basename(filePath) };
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
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      title: "Forget all sign-ins?",
      message: "Clear all cookies and site data in the built-in browser?",
      detail: "This signs you out of every site in the built-in browser. Your regular browser is not touched.",
      buttons: ["Forget all sign-ins", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response === 0) await forgetAllSignIns();
  });

  async function handleRpc(method, params = {}) {
    switch (method) {
      case "open":
        return openUrl(params.url);
      case "read":
        return readPage(params.maxChars);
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
      case "show":
        showWindow();
        return { ok: true };
      case "hide":
        if (win && !win.isDestroyed()) win.hide();
        return { ok: true };
      case "forget":
        return forgetAllSignIns();
      case "status": {
        const wc = pageView && !pageView.webContents.isDestroyed() ? pageView.webContents : null;
        return { open: Boolean(win && !win.isDestroyed() && win.isVisible()), url: wc ? wc.getURL() : "", title: wc ? wc.getTitle() : "" };
      }
      default:
        throw new Error(`Unknown browser method: ${method}`);
    }
  }

  function destroy() {
    if (win && !win.isDestroyed()) {
      win._forceClose = true;
      win.close();
    }
  }

  return { handleRpc, showWindow, forgetAllSignIns, destroy };
}

module.exports = { createBuiltInBrowser };
