import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The skills that ship with the app: `skills/<name>/SKILL.md`, written to be short enough for a small local model. */
export interface AppSkill {
  name: string;
  description: string;
  /** The instructions, without the frontmatter. */
  body: string;
}

const shipped = join(dirname(fileURLToPath(import.meta.url)), "..", "skills");

export function loadAppSkills(dir = shipped): AppSkill[] {
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      const text = readFileSync(join(dir, name, "SKILL.md"), "utf8").replace(/\r\n/g, "\n");
      const head = /^---\n([\s\S]*?)\n---\n/.exec(text);
      const description = head ? /^description:\s*(.+)$/m.exec(head[1])?.[1].trim() : undefined;
      return head && description ? [{ name, description, body: text.slice(head[0].length).trim() }] : [];
    } catch {
      return [];
    }
  });
}
