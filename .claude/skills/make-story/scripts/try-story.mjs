#!/usr/bin/env node
// Stages the browser demo with stories that are not published yet, the way the live demo would load downloaded ones.
//   node try-story.mjs <story-folder> [<story-folder> ...] [--out <dir>]
// Each <story-folder> holds story.json (its NOTICE.md and pictures beside it); <story-folder>.publish.json, if there, gives
// the notice and credit. Give a story and the one it continues (carryOver) together to play one into the other.
// It only writes the folder: serve that with any static server.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStoryArchive, storyIndexEntryFor } from "../../../../src/story-archive.ts";
import { STORY_INDEX_FORMAT, parseStoryIndex } from "../../../../src/story-index.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const sources = args.filter((a, i) => !a.startsWith("--") && !(outAt >= 0 && i === outAt + 1)).map((a) => resolve(a));
if (!sources.length) {
  console.error("usage: node try-story.mjs <story-folder> [<story-folder> ...] [--out <dir>]");
  process.exit(2);
}
const ids = sources.map((s) => basename(s));
const out = resolve(outAt >= 0 ? args[outAt + 1] : join(tmpdir(), `try-story-${ids[0]}`));

const entries = [];
const titles = [];
for (const [i, source] of sources.entries()) {
  const built = await buildStoryArchive(source, ids[i]);
  if (!built.ok) throw new Error(`${ids[i]}: ${built.reason}`);
  titles.push(built.title);
  const meta = existsSync(`${source}.publish.json`) ? JSON.parse(readFileSync(`${source}.publish.json`, "utf8")) : {};
  // A new version every time, so the page fetches the story again instead of keeping the one it has.
  const made = storyIndexEntryFor(built.archive, ids[i], { ...meta, version: String(Math.floor(Date.now() / 1000)), url: `https://example.invalid/${ids[i]}.tar` });
  if (!made.ok) throw new Error(`${ids[i]}: ${made.reason}`);
  entries.push(made.entry);
}
const index = { format: STORY_INDEX_FORMAT, stories: entries };
const checked = parseStoryIndex(index);
if (!checked.ok) throw new Error(checked.reason);

rmSync(out, { recursive: true, force: true });
execFileSync(process.execPath, [join(root, "demo", "stage.mjs"), "--out", out], { stdio: "inherit" });
const site = join(out, "packs");
for (const [i, source] of sources.entries()) {
  const copy = join(site, "stories", ids[i]);
  mkdirSync(copy, { recursive: true });
  const names = readdirSync(source, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith("."))
    .map((e) => relative(source, join(e.parentPath, e.name)).replaceAll("\\", "/"))
    .sort();
  for (const name of names) cpSync(join(source, name), join(copy, name));
  writeFileSync(join(copy, "files.json"), JSON.stringify(names));
}
writeFileSync(join(site, "stories.json"), JSON.stringify(index, null, 2));
writeFileSync(join(site, "index.json"), '{"format":1,"packs":[]}\n');
const remote = join(out, "remote-packs.js");
const code = readFileSync(remote, "utf8");
const local = code.replace(/^export const PACKS_SITE = .*$/m, 'export const PACKS_SITE = new URL("packs/", globalThis.location?.href ?? "http://localhost/").href; // local test build');
if (local === code) throw new Error("remote-packs.js has no PACKS_SITE line to point at the local copy");
writeFileSync(remote, local);

console.log(`\n${titles.join(", ")} ${titles.length > 1 ? "are" : "is"} in ${out}\nServe it, then open  http://127.0.0.1:8769/?story=${ids[0]}\n  python3 -m http.server 8769 --bind 127.0.0.1 --directory ${out}`);
