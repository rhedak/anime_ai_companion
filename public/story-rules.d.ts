export interface StoryRuleState {
  flags: string[];
  affection: Record<string, number>;
}
export function conditionHolds(cond: unknown, state: StoryRuleState): boolean;
export function openBranches<B extends { requires?: unknown }>(beat: { branches: B[] }, state: StoryRuleState): B[];
export function whenLabel(item: { when?: string; day?: number }): string;
export function beatScript(beat: { script?: unknown }, state: StoryRuleState): { speaker?: string; emotion?: string; text: string } | null;
export function beatArt(beat: { art?: unknown }, state: StoryRuleState): string | null;
export interface StoryCarryOver {
  from: string;
  title: string;
  prefix: string;
  endings: string[];
  flags: string[] | null;
  affection: string[] | null;
  cap: number | null;
  fresh: { label: string; ending: string; endingTitle: string; flags: string[]; affection: Record<string, number> };
  recap: Array<{ requires?: unknown; text: string }>;
}
export interface StoryCarried {
  from: string;
  fromTitle: string;
  fresh: boolean;
  ending: { id: string; title: string } | null;
  recap: string[];
}
export function carryOverOf(manifest: unknown): StoryCarryOver | null;
export function canCarry(carry: StoryCarryOver, saved: unknown): boolean;
export function carriedValues(carry: { cap: number | null }, values: unknown): Record<string, number>;
export function carriedStart(
  carry: StoryCarryOver,
  characterIds: string[],
  saved: unknown,
  fromTitle: string,
): { flags: string[]; affection: Record<string, number>; carried: StoryCarried };
export function justArrived(turns: Array<{ role: string; beatId: string }>, beatId: string): boolean;
export function paragraphs(text: string): string[];
export function takePictures(text: string): { text: string; marks: Array<{ at: number; id: string }> };
