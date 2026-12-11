#!/usr/bin/env node
// Stages the browser demo with a story that is not published yet, the way the live demo would load a downloaded one.
//   node try-story.mjs <story-folder> [--out <dir>]
// <story-folder> holds story.json (its NOTICE.md and pictures beside it); <story-folder>.publish.json, if there, gives
// the notice and credit. It only writes the folder: serve that with any static server.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStoryArchive, storyIndexEntryFor } from "../../../../src/story-archive.ts";
import { STORY_INDEX_FORMAT, parseStoryIndex } from "../../../../src/story-index.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const args = process.argv.slice(2);
if (!args[0] || args[0].startsWith("--")) {
  console.error("usage: node try-story.mjs <story-folder> [--out <dir>]");
  process.exit(2);
}
const source = resolve(args[0]);
const id = basename(source);
const outAt = args.indexOf("--out");
const out = resolve(outAt >= 0 ? args[outAt + 1] : join(tmpdir(), `try-story-${id}`));

const built = await buildStoryArchive(source, id);
if (!built.ok) throw new Error(built.reason);
const meta = existsSync(`${source}.publish.json`) ? JSON.parse(readFileSync(`${source}.publish.json`, "utf8")) : {};
// A new version every time, so the page fetches the story again instead of keeping the one it has.
const made = storyIndexEntryFor(built.archive, id, { ...meta, version: String(Math.floor(Date.now() / 1000)), url: `https://example.invalid/${id}.tar` });
if (!made.ok) throw new Error(made.reason);
const index = { format: STORY_INDEX_FORMAT, stories: [made.entry] };
const checked = parseStoryIndex(index);
if (!checked.ok) throw new Error(checked.reason);

rmSync(out, { recursive: true, force: true });
execFileSync(process.execPath, [join(root, "demo", "stage.mjs"), "--out", out], { stdio: "inherit" });
const site = join(out, "packs");
const copy = join(site, "stories", id);
mkdirSync(copy, { recursive: true });
const names = readdirSync(source, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && !e.name.startsWith("."))
  .map((e) => relative(source, join(e.parentPath, e.name)).replaceAll("\\", "/"))
  .sort();
for (const name of names) cpSync(join(source, name), join(copy, name));
writeFileSync(join(copy, "files.json"), JSON.stringify(names));
writeFileSync(join(site, "stories.json"), JSON.stringify(index, null, 2));
writeFileSync(join(site, "index.json"), '{"format":1,"packs":[]}\n');
const remote = join(out, "remote-packs.js");
const code = readFileSync(remote, "utf8");
const local = code.replace(/^export const PACKS_SITE = .*$/m, 'export const PACKS_SITE = new URL("packs/", globalThis.location?.href ?? "http://localhost/").href; // local test build');
if (local === code) throw new Error("remote-packs.js has no PACKS_SITE line to point at the local copy");
writeFileSync(remote, local);

console.log(`\n${built.title} is in ${out}\nServe it, then open  http://127.0.0.1:8769/?story=${id}\n  python3 -m http.server 8769 --bind 127.0.0.1 --directory ${out}`);
