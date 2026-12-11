/**
 * Builds a Story mode download for the packs repository. The running app does not call this.
 *
 *   node src/story-archive-cli.ts build <story-folder> --id <id> -o <archive.tar>
 *   node src/story-archive-cli.ts index <archive.tar> --id <id> --version <version> --url <https-url> [--notice text] [--credit text] [--ai-made]
 *   node src/story-archive-cli.ts check-index <stories.json>
 *   node src/story-archive-cli.ts restore <archive.tar> --id <id> -o <folder>
 */
import { realpathSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildStoryArchive, restoreStoryArchive, storyIndexEntryFor } from "./story-archive.ts";
import { STORY_INDEX_FORMAT, parseStoryIndex } from "./story-index.ts";

const USAGE = `Build, describe or check a Story mode download.

  node src/story-archive-cli.ts build <story-folder> --id <id> -o <archive.tar>
  node src/story-archive-cli.ts index <archive.tar> --id <id> --version <version> --url <https-url> [--notice text] [--credit text] [--ai-made]
  node src/story-archive-cli.ts check-index <stories.json>
  node src/story-archive-cli.ts restore <archive.tar> --id <id> -o <folder>

index prints a stories.json document with that one story; check-index checks a whole list the way the app does.`;

export async function main(argv: string[]): Promise<number> {
  const [command, target, ...rest] = argv;
  const opts = new Map<string, string>();
  let aiMade = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--ai-made") aiMade = true;
    else if (arg === "-o" || arg.startsWith("--")) {
      const value = rest[i + 1];
      if (value === undefined) return fail(`${arg} needs a value.`);
      opts.set(arg === "-o" ? "out" : arg.slice(2), value);
      i++;
    } else return fail(`Unexpected ${arg}.`);
  }
  if (!command || !target) return fail(USAGE);
  const id = opts.get("id") ?? "";

  if (command === "build") {
    const out = opts.get("out");
    if (!out || !id) return fail("build needs --id and -o.");
    const built = await buildStoryArchive(target, id);
    if (!built.ok) return fail(built.reason);
    await writeFile(out, built.archive);
    console.log(`${built.title}: ${built.files} files, ${built.filesBytes} bytes, archive ${built.archive.length} bytes`);
    return 0;
  }
  if (command === "index") {
    const version = opts.get("version");
    const url = opts.get("url");
    if (!id || !version || !url) return fail("index needs --id, --version and --url.");
    const made = storyIndexEntryFor(await readFile(target), id, { version, url, notice: opts.get("notice"), credit: opts.get("credit"), aiMade: aiMade || undefined });
    if (!made.ok) return fail(made.reason);
    const doc = { format: STORY_INDEX_FORMAT, stories: [made.entry] };
    const checked = parseStoryIndex(doc);
    if (!checked.ok) return fail(checked.reason);
    console.log(JSON.stringify(doc, null, 2));
    return 0;
  }
  if (command === "check-index") {
    const checked = parseStoryIndex(JSON.parse(await readFile(target, "utf8")));
    if (!checked.ok) return fail(checked.reason);
    console.log(`story list ok, ${checked.index.stories.length} stories`);
    return 0;
  }
  if (command === "restore") {
    const out = opts.get("out");
    if (!out || !id) return fail("restore needs --id and -o.");
    const restored = await restoreStoryArchive(await readFile(target), out, id);
    if (!restored.ok) return fail(restored.reason);
    console.log(`restored ${restored.files.length} files into ${out}`);
    return 0;
  }
  return fail(USAGE);
}

function fail(message: string): number {
  console.error(message);
  return 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
