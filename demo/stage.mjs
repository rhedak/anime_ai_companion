#!/usr/bin/env node
// Assembles the browser demo as a flat static folder (out/demo by default) from three places: the page itself (public/), the demo's own
// files (demo/), and the renderer: the creator's TypeScript (its `ts/src`, from the same place the app finds it) and this app's
// src/render-ops.ts, both compiled to browser JavaScript with this repository's `tsc` (tsconfig.demo.json for ours, the creator's own
// ts/tsconfig.web.json for its code). Nothing is downloaded by the page except these files: no Python, no Pyodide, no CDN.
//
//   node demo/stage.mjs                 stage into out/demo
//   node demo/stage.mjs --serve [port]  stage, then serve it on http://127.0.0.1:<port> (default 8765)
//   node demo/stage.mjs --out <dir>     stage somewhere else
//
// Nothing here is served by the app; the folder is what a static host (GitHub Pages) would publish.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCreatorSrc } from "../src/creator.ts";
import { packCharacters, packInfo, readPack } from "../src/frame-pack.ts";

/** The picture packs the demo offers, by folder name in packs/. Each is copied in whole, so it is only fetched when someone chooses it. */
export const DEMO_PACKS = ["risa-dress", "franzi-dress"];

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.indexOf(name);
const out = resolve(flag("--out") >= 0 ? args[flag("--out") + 1] : join(root, "out", "demo"));

/** Runs this repository's TypeScript compiler (the `typescript` dev dependency) and stops with its own output if it reports an error. */
function tsc(args) {
  const bin = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  try {
    execFileSync(process.execPath, [bin, ...args], { cwd: root, stdio: "pipe", encoding: "utf8" });
  } catch (err) {
    throw new Error(`tsc ${args.join(" ")} failed:\n${err.stdout ?? ""}${err.stderr ?? ""}`);
  }
}

/**
 * The creator's TypeScript as browser JavaScript, in `<target>/creator/js`. It is the creator's own build (`<creator>/ts/tsconfig.web.json`,
 * the one its web tool uses: it rewrites the `.ts` imports to `.js`, which a browser needs), run with this repository's compiler. That config
 * asks for Node's types, which only exist in a checkout that ran `npm install` in `ts/`; the pinned clone has none, so the types come from this
 * repository's own `@types/node` (`--typeRoots`). The renderer itself imports nothing from Node, but the folder also holds tools that do (the cover and cast
 * sheets read files): those modules, and any that import them, are left out of what is staged, since nothing the demo loads reaches them.
 */
function buildCreator(creatorSrc, target) {
  const config = join(dirname(creatorSrc), "tsconfig.web.json");
  if (!existsSync(config)) throw new Error(`${config} is missing: the creator at ${creatorSrc} has no browser build, so the demo cannot draw with it`);
  const typeRoots = dirname(dirname(createRequire(import.meta.url).resolve("@types/node/package.json")));
  const out = join(target, "creator", "js");
  tsc(["-p", config, "--outDir", out, "--typeRoots", typeRoots]);
  pruneNodeOnly(out);
}

/** Removes the compiled modules that import from Node, and (repeatedly) the ones that import a removed module. A browser could not load them. */
function pruneNodeOnly(dir) {
  const names = readdirSync(dir).filter((f) => f.endsWith(".js"));
  const text = new Map(names.map((f) => [f, readFileSync(join(dir, f), "utf8")]));
  const gone = new Set(names.filter((f) => /\bfrom "node:|\brequire\(/.test(text.get(f))));
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of names) {
      if (gone.has(f)) continue;
      if ([...gone].some((g) => text.get(f).includes(`"./${g}"`))) (gone.add(f), (grew = true));
    }
  }
  for (const f of gone) rmSync(join(dir, f), { force: true });
}

export async function stage(target = out) {
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });

  // The page, as it is, except two things a static host changes: the user's stylesheet is a relative path, and the page is told to use
  // the demo's socket (loaded first; module scripts run in the order they appear).
  for (const name of readdirSync(join(root, "public"))) {
    if (name.endsWith(".d.ts")) continue;
    cpSync(join(root, "public", name), join(target, name), { recursive: true });
  }
  let html = readFileSync(join(target, "index.html"), "utf8");
  html = html.replace('href="/custom.css"', 'href="custom.css"');
  const appTag = '<script type="module" src="app.js"></script>';
  if (!html.includes(appTag)) throw new Error("public/index.html no longer loads app.js the way the demo expects");
  html = html.replace(appTag, `<script type="module" src="demo-boot.js"></script>\n  ${appTag}`);
  // Demo mode: its stylesheet, a title that says so, and a banner that says what this is and where the real thing is.
  const styleTag = '<link rel="stylesheet" href="style.css">';
  if (!html.includes(styleTag) || !html.includes("<body>") || !/<title>[^<]*<\/title>/.test(html)) throw new Error("public/index.html has changed shape: update demo/stage.mjs");
  html = html.replace(styleTag, `${styleTag}\n  <link rel="stylesheet" href="demo.css">`);
  html = html.replace(/<title>[^<]*<\/title>/, "<title>Anime AI Companion (demo)</title>");
  // A link to the demo shows this card when it is shared. Crawlers run no script and a static host sends them the same page
  // for every ?pack= and ?story=, so it is one card for the demo as a whole; the picture is the documentation site's.
  const site = "https://rhedak.github.io/anime_ai_companion/";
  const card = "Try the anime companion in your browser: change her look, or play a story. Free and open source.";
  const social = [
    `<meta name="description" content="${card}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Anime AI Companion">`,
    `<meta property="og:title" content="Anime AI Companion (demo)">`,
    `<meta property="og:description" content="${card}">`,
    `<meta property="og:image" content="${site}assets/og-banner.jpg">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="Anime AI Companion: two of the drawn characters beside the title">`,
    `<meta name="twitter:card" content="summary_large_image">`,
  ];
  html = html.replace("</title>", `</title>\n  ${social.join("\n  ")}`);
  // The demo's stories are played by clicking choices; typing your own is the full app's.
  const storyLead = "Pick a scenario to play. Type your choices freely in your own words.";
  if (!html.includes(storyLead)) throw new Error("public/index.html's Story picker line has changed: update demo/stage.mjs");
  html = html.replace(storyLead, "Pick a scenario to play. In this demo you pick from the choices; the full app lets you answer in your own words.");
  html = html.replace(
    "<body>",
    `<body class="demo">
  <div class="demo-banner" role="note"><span class="demo-banner-short">A demo: it runs in your browser, nothing is sent anywhere.</span><span class="demo-banner-full">This is a demo that runs entirely in your browser: nothing you type is sent anywhere. The real thing runs on your own computer, in front of your coding agent.</span><span class="demo-banner-links"><a href="https://github.com/rhedak/anime_ai_companion">Get it on GitHub</a> · <a href="https://rhedak.github.io/anime_ai_companion/">Documentation</a></span><a class="demo-banner-cta" href="https://rhedak.github.io/anime_ai_companion/download.html">Download the full version</a><button type="button" class="demo-banner-toggle" aria-expanded="true" aria-label="Hide most of this notice" title="Hide most of this notice">▴</button></div>`,
  );
  writeFileSync(join(target, "index.html"), html);
  writeFileSync(join(target, "custom.css"), "/* the demo has no user stylesheet */\n");

  // In the repository the demo's files import the shared ones as "../public/x.js"; staged, everything sits in one folder.
  for (const name of readdirSync(join(root, "demo"))) {
    if (name.endsWith(".css")) cpSync(join(root, "demo", name), join(target, name));
    if (!name.endsWith(".js")) continue;
    writeFileSync(join(target, name), readFileSync(join(root, "demo", name), "utf8").replaceAll('"../public/', '"./'));
  }
  cpSync(join(root, "emotions.json"), join(target, "emotions.json"));

  // The picture packs: their pictures, a thumbnail for the gallery (the page asks for pack-thumb/<name>), and the list the socket hands the page.
  const emotionNames = Object.keys(JSON.parse(readFileSync(join(root, "emotions.json"), "utf8")));
  const packs = {};
  for (const name of DEMO_PACKS) {
    const read = await readPack(join(root, "packs"), name, emotionNames);
    if (!read.ok) throw new Error(`the demo's pack "${name}" cannot be read: ${read.reason}`);
    mkdirSync(join(target, "frames", name), { recursive: true });
    for (const [file, { path }] of read.pack.files) cpSync(path, join(target, "frames", name, file));
    mkdirSync(join(target, "pack-thumb"), { recursive: true });
    cpSync(read.pack.files.get(read.pack.emotions.neutral.idle).path, join(target, "pack-thumb", name));
    packs[name] = packInfo(read.pack, `frames/${encodeURIComponent(name)}/`);
  }
  writeFileSync(join(target, "packs.json"), JSON.stringify(packs, null, 1) + "\n");
  // Which character each belongs to (packs/characters/<id>.txt), so the gallery groups an outfit with the others of her character.
  writeFileSync(join(target, "characters.json"), JSON.stringify(await packCharacters([join(root, "packs")], DEMO_PACKS), null, 1) + "\n");

  // Bundled Story mode scenarios only, never anything from data/ (JSON manifests + backgrounds/protagonist portrait for the choice-driven VN demo).
  const storiesRoot = join(root, "stories");
  const stagedStories = [];
  // `protagonist` is the first story's picture (older pages read only that); `protagonists` and `sprites` are per story.
  const storyAssets = { backgrounds: {}, endings: {}, scenes: {}, protagonist: null, protagonists: {}, sprites: {} };
  if (existsSync(storiesRoot)) {
    for (const ent of readdirSync(storiesRoot, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const file = join(storiesRoot, ent.name, "story.json");
      if (!existsSync(file)) continue;
      mkdirSync(join(target, "stories", ent.name), { recursive: true });
      cpSync(file, join(target, "stories", ent.name, "story.json"));
      stagedStories.push(ent.name);
      const bgs = [];
      const bgSrc = join(storiesRoot, ent.name, "backgrounds");
      if (existsSync(bgSrc)) {
        mkdirSync(join(target, "stories", ent.name, "backgrounds"), { recursive: true });
        for (const f of readdirSync(bgSrc)) {
          if (!/\.(webp|png|jpe?g)$/i.test(f)) continue;
          const id = f.replace(/\.[^.]+$/, "");
          if (bgs.includes(id)) continue;
          cpSync(join(bgSrc, f), join(target, "stories", ent.name, "backgrounds", f));
          bgs.push(id);
        }
      }
      if (bgs.length) storyAssets.backgrounds[ent.name] = bgs;
      // The endings' pictures, and the scenes' own.
      for (const kind of ["endings", "scenes"]) {
        const names = [];
        const src = join(storiesRoot, ent.name, kind);
        if (existsSync(src)) {
          mkdirSync(join(target, "stories", ent.name, kind), { recursive: true });
          for (const f of readdirSync(src)) {
            if (!/\.(webp|png|jpe?g)$/i.test(f)) continue;
            const id = f.replace(/\.[^.]+$/, "");
            if (names.includes(id)) continue;
            cpSync(join(src, f), join(target, "stories", ent.name, kind, f));
            names.push(id);
          }
        }
        if (names.length) storyAssets[kind][ent.name] = names;
      }
      const bundledProtag = join(storiesRoot, ent.name, "protagonist.webp");
      if (existsSync(bundledProtag)) {
        cpSync(bundledProtag, join(target, "stories", ent.name, "protagonist.webp"));
        if (!storyAssets.protagonist) storyAssets.protagonist = `stories/${encodeURIComponent(ent.name)}/protagonist.webp`;
        storyAssets.protagonists[ent.name] = `stories/${encodeURIComponent(ent.name)}/protagonist.webp`;
      }
      // A story's own character sprites (sprites/<character>/<emotion>[-blink|-talkN].webp), the same names the server accepts.
      const spriteSrc = join(storiesRoot, ent.name, "sprites");
      if (existsSync(spriteSrc)) {
        const byChar = {};
        for (const c of readdirSync(spriteSrc, { withFileTypes: true })) {
          if (!c.isDirectory() || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(c.name)) continue;
          const stems = {};
          for (const f of readdirSync(join(spriteSrc, c.name))) {
            const m = /^((?:neutral|happy|shy|surprised|sad|angry|thinking)(?:-blink|-talk[1-3])?)\.(webp|png)$/.exec(f);
            if (!m || stems[m[1]]) continue;
            mkdirSync(join(target, "stories", ent.name, "sprites", c.name), { recursive: true });
            cpSync(join(spriteSrc, c.name, f), join(target, "stories", ent.name, "sprites", c.name, f));
            stems[m[1]] = `stories/${encodeURIComponent(ent.name)}/sprites/${encodeURIComponent(c.name)}/${f}`;
          }
          if (Object.keys(stems).length) byChar[c.name] = stems;
        }
        if (Object.keys(byChar).length) storyAssets.sprites[ent.name] = byChar;
      }
    }
  }
  writeFileSync(join(target, "stories.json"), JSON.stringify(stagedStories) + "\n");
  writeFileSync(join(target, "story-assets.json"), JSON.stringify(storyAssets) + "\n");

  // The renderer: this app's request handling (src/render-ops.ts) in `js/`, the creator's drawing code in `creator/js/` (demo/render-bridge.js
  // imports both by relative URL). The creator comes from wherever the app finds it.
  const creatorSrc = resolve(await resolveCreatorSrc());
  tsc(["-p", "tsconfig.demo.json", "--outDir", join(target, "js")]);
  buildCreator(creatorSrc, target);
  const files = readdirSync(join(target, "creator", "js")).filter((f) => f.endsWith(".js")).length + readdirSync(join(target, "js")).length;
  return { target, files };
}

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp" };

/** A small static file server for a staged folder (or the whole built site), on 127.0.0.1 only. */
export function serve(dir, port) {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    // A folder is its index.html; "/demo" becomes "/demo/" so its relative links work, as a static host does.
    if (path !== "/" && !path.endsWith("/") && existsSync(join(dir, path)) && statSync(join(dir, path)).isDirectory()) return void res.writeHead(301, { location: `${path}/` }).end();
    const file = normalize(join(dir, path.endsWith("/") ? `${path}index.html` : path));
    if (file !== dir && !file.startsWith(dir + sep)) return void res.writeHead(403).end();
    if (!existsSync(file) || !statSync(file).isFile()) return void res.writeHead(404).end("Not found");
    const body = readFileSync(file);
    // The gallery's thumbnails have no extension (the page asks for pack-thumb/<name>); say what they are from their first bytes.
    const thumbnail = path.startsWith("/pack-thumb/") ? (body.toString("ascii", 0, 4) === "RIFF" ? "image/webp" : "image/png") : null;
    res.writeHead(200, { "content-type": types[extname(file)] ?? thumbnail ?? "application/octet-stream", "cache-control": "no-cache" });
    res.end(body);
  });
  server.listen(port, "127.0.0.1", () => console.log(`serving ${relative(process.cwd(), dir) || dir} on http://127.0.0.1:${port}/`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const done = await stage();
  console.log(`staged ${done.files} compiled files into ${relative(process.cwd(), done.target) || done.target}`);
  const at = flag("--serve");
  if (at >= 0) serve(out, Number(args[at + 1]) || 8765);
}
