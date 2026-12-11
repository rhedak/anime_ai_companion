export interface StoryRuleState {
  flags: string[];
  affection: Record<string, number>;
}
export function conditionHolds(cond: unknown, state: StoryRuleState): boolean;
export function openBranches<B extends { requires?: unknown }>(beat: { branches: B[] }, state: StoryRuleState): B[];
export function whenLabel(item: { when?: string; day?: number }): string;
export function beatScript(beat: { script?: unknown }, state: StoryRuleState): { speaker?: string; emotion?: string; text: string } | null;
export function beatArt(beat: { art?: unknown }, state: StoryRuleState): string | null;
export function justArrived(turns: Array<{ role: string; beatId: string }>, beatId: string): boolean;
export function paragraphs(text: string): string[];
export function takePictures(text: string): { text: string; marks: Array<{ at: number; id: string }> };
