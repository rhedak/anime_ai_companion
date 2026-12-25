/**
 * Where the time of a reply that used the built-in browser goes: the browser's own actions, waiting for the user's Allow, and the
 * rest, which is nearly all the model. Off until `/browser timing on`, memory only. It keeps tool names, times and sizes, never
 * addresses or page text.
 */
export interface TimedCall {
  tool: string;
  /** Milliseconds since the reply began. */
  start: number;
  end: number;
  /** Of that, how long a permission card waited for the user. */
  asked: number;
  textBytes: number;
  imageBytes: number;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const size = (bytes: number) => `${Math.round(bytes / 1024)} KB`;

/** The time covered by these spans, counting overlapping ones once (a brain may call two tools at a time). */
function covered(calls: TimedCall[]): number {
  let total = 0;
  let upTo = 0;
  for (const call of [...calls].sort((a, b) => a.start - b.start)) {
    total += Math.max(0, call.end - Math.max(call.start, upTo));
    upTo = Math.max(upTo, call.end);
  }
  return total;
}

export function formatTiming(calls: TimedCall[], total: number): string {
  const inCalls = covered(calls);
  const asked = Math.min(inCalls, calls.reduce((sum, c) => sum + c.asked, 0));
  const rest = Math.max(0, total - inCalls);
  const text = calls.reduce((sum, c) => sum + c.textBytes, 0);
  const images = calls.reduce((sum, c) => sum + c.imageBytes, 0);
  let upTo = 0;
  const steps = calls.map((c, i) => {
    const gap = Math.max(0, c.start - upTo);
    upTo = Math.max(upTo, c.end);
    const got = [size(c.textBytes), ...(c.imageBytes ? [`${size(c.imageBytes)} of picture`] : [])].join(" + ");
    return `${i + 1}. after ${seconds(gap)}: ${c.tool} took ${seconds(c.end - c.start - c.asked)}, sent back ${got}`;
  });
  return [
    `Browser timing: ${seconds(total)} in all. Model and everything else ${seconds(rest)} (${total ? Math.round((rest / total) * 100) : 0}%), ` +
      `browser ${seconds(inCalls - asked)}, waiting for your Allow ${seconds(asked)}.`,
    `${calls.length} browser call${calls.length === 1 ? "" : "s"}, ${size(text)} of text${images ? ` and ${size(images)} of pictures` : ""} sent to the model.`,
    ...steps,
    `then ${seconds(Math.max(0, total - upTo))} to finish the reply`,
  ].join("\n");
}

export function createBrowserTiming(now: () => number = () => performance.now()) {
  let on = false;
  /** The reply being timed, or null between replies and while timing is off. */
  let reply: { began: number; calls: TimedCall[] } | null = null;
  let current: TimedCall | null = null;

  return {
    get on(): boolean {
      return on;
    },
    set(value: boolean): void {
      on = value;
      if (!value) reply = current = null;
    },
    /** A reply begins. The returned function ends it and answers with the report, or null when she did not use the browser. */
    begin(): () => string | null {
      if (!on) return () => null;
      const mine = (reply = { began: now(), calls: [] as TimedCall[] });
      return () => {
        if (reply !== mine) return null;
        reply = null;
        return mine.calls.length ? formatTiming(mine.calls, now() - mine.began) : null;
      };
    },
    async call<T extends { content: Array<{ type: string; text?: string; data?: string }> }>(tool: string, run: () => Promise<T>): Promise<T> {
      const mine = reply;
      if (!mine) return run();
      const entry: TimedCall = { tool, start: now() - mine.began, end: 0, asked: 0, textBytes: 0, imageBytes: 0 };
      current = entry;
      const result = await run();
      entry.end = now() - mine.began;
      for (const item of result.content) {
        if (item.type === "text") entry.textBytes += Buffer.byteLength(item.text ?? "");
        else entry.imageBytes += Math.round(((item.data?.length ?? 0) * 3) / 4);
      }
      mine.calls.push(entry);
      return result;
    },
    /** Wraps a wait for the user, so it is not counted as the browser's time. */
    async asking<T>(wait: () => Promise<T>): Promise<T> {
      const entry = current;
      const from = now();
      try {
        return await wait();
      } finally {
        if (entry) entry.asked += now() - from;
      }
    },
  };
}
