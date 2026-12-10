import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { PackFetch, PackFetchResponse } from "../src/pack-install.ts";
import { buildStoryArchive, storyFileKind, storyIndexEntryFor } from "../src/story-archive.ts";
import { parseStoryIndex } from "../src/story-index.ts";
import { DEFAULT_STORY_INDEX_URL, STORY_MARKER, createStoryInstaller, storyIndexUrl } from "../src/story-install.ts";
import { listStories } from "../src/story.ts";
import { writeTar } from "../src/tar-store.ts";
import { removeDir } from "./helpers/platform.ts";
import { cannotRunServer, startServer } from "./helpers/server.ts";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f2a0f70000000049454e44ae426082", "hex");
const INDEX = "https://example.test/stories.json";
const ASSET = "https://github.com/o/r/releases/download/story-trial-v1/story-trial-v1.tar";

function storyJson(id = "trial", title = "Trial") {
  return JSON.stringify({
    format: 1,
    id,
    title,
    subtitle: "A test",
    blurb: "A small story\nover two lines.",
    protagonist: { defaultName: "Ren", pack: "" },
    characters: [{ id: "dra", name: "Dra", pack: "" }],
    locations: { shop: { name: "Shop" } },
    beats: [{ id: "a", locationId: "shop", summary: "Start.", cast: [], branches: [] }],
  });
}

async function storyFolder(extra: Record<string, Buffer | string> = {}, id = "trial"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "story-src-"));
  const files: Record<string, Buffer | string> = { "story.json": storyJson(id), "NOTICE.md": "Terms.\n", "sprites/dra/neutral.png": PNG, "backgrounds/shop.png": PNG, ...extra };
  for (const [name, data] of Object.entries(files)) {
    await mkdir(join(dir, name, ".."), { recursive: true });
    await writeFile(join(dir, name), data);
  }
  return dir;
}

function response(status: number, body: Buffer, url: string): PackFetchResponse {
  return { ok: status >= 200 && status < 300, status, url, headers: { get: (n) => (n.toLowerCase() === "content-length" ? String(body.length) : null) }, arrayBuffer: async () => Uint8Array.from(body).buffer };
}

/** A fake packs site: the list and one archive. Counts what was fetched. */
function site(archive: Buffer, entryChanges: Record<string, unknown> = {}) {
  const made = storyIndexEntryFor(archive, "trial", { version: "1", url: ASSET, notice: "A test notice." });
  assert.ok(made.ok, made.ok ? "" : made.reason);
  const index = { format: 1, stories: [{ ...made.entry, ...entryChanges }] };
  const fetched: string[] = [];
  const fetch: PackFetch = async (url) => {
    fetched.push(url);
    if (url === INDEX) return response(200, Buffer.from(JSON.stringify(index)), url);
    if (url === ASSET) return response(200, archive, url);
    return response(404, Buffer.alloc(0), url);
  };
  return { fetch, fetched, index };
}

describe("story downloads", () => {
  it("knows which files a story may have", () => {
    assert.equal(storyFileKind("story.json"), "story");
    assert.equal(storyFileKind("NOTICE.md"), "text");
    assert.equal(storyFileKind("sprites/draconia/happy-talk2.webp"), "image");
    assert.equal(storyFileKind("backgrounds/great-hall.jpg"), "image");
    assert.equal(storyFileKind("protagonist.png"), "image");
    for (const bad of ["../x.webp", "sprites/dra/laugh.webp", "sprites/dra/x/neutral.webp", "backgrounds/Hall.webp", "script.js", "backgrounds/a.svg"]) assert.equal(storyFileKind(bad), null, bad);
  });

  it("builds an archive only from a folder the app can read", async () => {
    const ok = await buildStoryArchive(await storyFolder({ ".DS_Store": "junk" }), "trial");
    assert.ok(ok.ok);
    assert.equal(ok.files, 4, "dotfiles are left out");
    const stray = await buildStoryArchive(await storyFolder({ "notes.txt": "draft" }), "trial");
    assert.ok(!stray.ok && /notes\.txt/.test(stray.reason));
    const fake = await buildStoryArchive(await storyFolder({ "sprites/dra/happy.webp": "not a picture" }), "trial");
    assert.ok(!fake.ok && /happy\.webp/.test(fake.reason));
    const wrongId = await buildStoryArchive(await storyFolder(), "other");
    assert.ok(!wrongId.ok && /id "other"/.test(wrongId.reason));
    const dir = await storyFolder();
    await writeFile(join(dir, "NOTICE.md"), "");
    assert.ok(!(await buildStoryArchive(dir, "trial")).ok, "an empty notice is refused");
  });

  it("checks the list's fields", () => {
    const entry = { id: "trial", title: "Trial", version: "1", sizes: { archiveBytes: 10 }, hashes: { sha256: "a".repeat(64) }, url: ASSET };
    assert.ok(parseStoryIndex({ format: 1, stories: [entry] }).ok);
    assert.ok(!parseStoryIndex({ format: 1, stories: [{ ...entry, url: "http://example.com/a.tar" }] }).ok, "not https");
    assert.ok(!parseStoryIndex({ format: 1, stories: [{ ...entry, extra: 1 }] }).ok, "an unknown field");
    assert.ok(!parseStoryIndex({ format: 1, stories: [{ ...entry, id: "../x" }] }).ok);
    assert.ok(!parseStoryIndex({ format: 1, stories: [entry, entry] }).ok, "twice");
    assert.ok(!parseStoryIndex({ format: 1, packs: [] }).ok);
    assert.equal(storyIndexUrl({}), DEFAULT_STORY_INDEX_URL);
    assert.equal(storyIndexUrl({ COMPANION_STORY_INDEX: "off" }), null);
  });

  it("fetches nothing until asked, then installs a checked story that the Story picker lists", async () => {
    const built = await buildStoryArchive(await storyFolder(), "trial");
    assert.ok(built.ok);
    const { fetch, fetched } = site(built.archive);
    const dest = await mkdtemp(join(tmpdir(), "stories-"));
    const installer = createStoryInstaller({ destDir: dest, indexUrl: INDEX, fetch });
    assert.deepEqual(fetched, [], "creating the installer fetches nothing");

    const listed = await installer.list();
    assert.ok(listed.ok);
    assert.deepEqual(fetched, [INDEX]);
    const item = listed.stories[0];
    assert.equal(item.title, "Trial");
    assert.equal(item.blurb, "A small story over two lines.");
    assert.equal(item.notice, "A test notice.");
    assert.equal(item.host, "github.com");
    assert.equal(item.installed, null);

    const progress: string[] = [];
    const done = await installer.install("trial", (e) => progress.push(e.phase));
    assert.deepEqual(done, { ok: true, status: "installed", id: "trial", version: "1", updated: false });
    assert.ok(progress.includes("verify") && progress.includes("done"));
    assert.ok(existsSync(join(dest, "trial", "sprites", "dra", "neutral.png")));
    assert.ok(existsSync(join(dest, "trial", STORY_MARKER)));
    assert.deepEqual((await readdir(dest)).sort(), ["trial"], "no temporary files are left");
    const catalog = listStories(join(dest, "none"), dest, join(dest, "saves"));
    assert.deepEqual(catalog.map((c) => c.id), ["trial"]);

    const relisted = await installer.list(false);
    assert.ok(relisted.ok);
    assert.equal(relisted.stories[0].installed, "1");
    assert.equal(fetched.filter((u) => u === INDEX).length, 1, "list(false) uses the list already loaded");
    const again = await installer.install("trial");
    assert.ok(again.ok && again.status === "already");
  });

  it("refuses a download that does not match the list, and never replaces the player's own folder", async () => {
    const built = await buildStoryArchive(await storyFolder(), "trial");
    assert.ok(built.ok);
    const dest = await mkdtemp(join(tmpdir(), "stories-"));
    const tampered = site(built.archive, { hashes: { sha256: "0".repeat(64) } });
    const a = createStoryInstaller({ destDir: dest, indexUrl: INDEX, fetch: tampered.fetch });
    await a.list();
    const bad = await a.install("trial");
    assert.ok(!bad.ok && /sha256/.test(bad.reason));
    assert.ok(!existsSync(join(dest, "trial")));

    await mkdir(join(dest, "trial"));
    await writeFile(join(dest, "trial", "story.json"), storyJson("trial", "Mine"));
    const b = createStoryInstaller({ destDir: dest, indexUrl: INDEX, fetch: site(built.archive).fetch });
    const listed = await b.list();
    assert.ok(listed.ok && listed.stories[0].blocked);
    const refused = await b.install("trial");
    assert.ok(!refused.ok && /left as it is/.test(refused.reason));
    assert.match(await readFile(join(dest, "trial", "story.json"), "utf8"), /Mine/);
  });

  it("refuses an archive with a file the app would not read, even when the hash matches", async () => {
    const files = [
      { name: "story.json", data: Buffer.from(storyJson()) },
      { name: "NOTICE.md", data: Buffer.from("Terms.\n") },
      { name: "run.sh", data: Buffer.from("echo hi\n") },
    ];
    const tar = writeTar(files);
    assert.ok(tar.ok);
    const sha = createHash("sha256").update(tar.archive).digest("hex");
    const index = { format: 1, stories: [{ id: "trial", title: "Trial", version: "1", sizes: { archiveBytes: tar.archive.length }, hashes: { sha256: sha }, url: ASSET }] };
    const fetch: PackFetch = async (url) => response(200, url === INDEX ? Buffer.from(JSON.stringify(index)) : tar.archive, url);
    const dest = await mkdtemp(join(tmpdir(), "stories-"));
    const installer = createStoryInstaller({ destDir: dest, indexUrl: INDEX, fetch });
    await installer.list();
    const result = await installer.install("trial");
    assert.ok(!result.ok && /run\.sh/.test(result.reason));
    assert.deepEqual(await readdir(dest), []);
    await removeDir(dest);
  });

  it("offers an update for a story it installed, and replaces it only when asked", async () => {
    const v1 = await buildStoryArchive(await storyFolder(), "trial");
    const v2 = await buildStoryArchive(await storyFolder({ "story.json": storyJson("trial", "Trial, again") }), "trial");
    assert.ok(v1.ok && v2.ok);
    const dest = await mkdtemp(join(tmpdir(), "stories-"));
    const first = createStoryInstaller({ destDir: dest, indexUrl: INDEX, fetch: site(v1.archive).fetch });
    await first.list();
    assert.ok((await first.install("trial")).ok);
    const second = createStoryInstaller({ destDir: dest, indexUrl: INDEX, fetch: site(v2.archive, { version: "2" }).fetch });
    const listed = await second.list();
    assert.ok(listed.ok && listed.stories[0].update && listed.stories[0].installed === "1");
    assert.match(await readFile(join(dest, "trial", "story.json"), "utf8"), /"Trial"/, "listing changes nothing");
    const updated = await second.install("trial");
    assert.ok(updated.ok && updated.updated && updated.version === "2");
    assert.match(await readFile(join(dest, "trial", "story.json"), "utf8"), /Trial, again/);
    assert.deepEqual((await readdir(dest)).sort(), ["trial"]);
  });
});

describe("the app's Story picker and the story list", () => {
  it("lists stories only when the page asks, installs one on the page's yes, and the picker then has it", { skip: cannotRunServer() ?? false, timeout: 60_000 }, async () => {
    const built = await buildStoryArchive(await storyFolder(), "trial");
    assert.ok(built.ok);
    const hits: string[] = [];
    let index = Buffer.alloc(0);
    const server = createServer((req, res) => {
      const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      hits.push(path);
      const body = path === "/stories.json" ? index : path === "/trial.tar" ? built.archive : null;
      if (body) res.writeHead(200).end(body);
      else res.writeHead(404).end("no");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const made = storyIndexEntryFor(built.archive, "trial", { version: "1", url: ASSET });
    assert.ok(made.ok);
    index = Buffer.from(JSON.stringify({ format: 1, stories: [{ ...made.entry, url: `${origin}/trial.tar` }] }));
    const app = await startServer({ env: { COMPANION_STORY_INDEX: `${origin}/stories.json` } });
    try {
      const client = await app.client();
      const from = client.mark;
      client.send({ type: "story-catalog" });
      await client.next((e) => e.type === "story-catalog", 10_000, from);
      assert.deepEqual(hits, [], "opening the Story picker fetches nothing");

      client.send({ type: "story-remote" });
      const listed = await client.next((e) => e.type === "story-remote", 10_000, from);
      assert.equal(listed.stories[0].id, "trial");
      assert.equal(listed.stories[0].host, "127.0.0.1");
      assert.equal(listed.stories[0].bytes, built.archive.length);
      assert.deepEqual(hits, ["/stories.json"]);

      const installing = client.mark;
      client.send({ type: "story-install", storyId: "trial" });
      const catalog = await client.next((e) => e.type === "story-catalog" && e.stories.some((s: { id: string }) => s.id === "trial"), 20_000, installing);
      assert.equal(catalog.stories.find((s: { id: string }) => s.id === "trial").title, "Trial");
      const relisted = await client.next((e) => e.type === "story-remote", 10_000, installing);
      assert.equal(relisted.stories[0].installed, "1");
      assert.ok(existsSync(join(app.dir, "data", "stories", "trial", "story.json")));
    } finally {
      await app.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
