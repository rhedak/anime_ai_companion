import assert from "node:assert/strict";
import { test } from "node:test";
import { createBrowserTiming } from "../src/browser-timing.ts";

const page = { content: [{ type: "text", text: "x".repeat(2048) }] };

test("off by default: nothing is timed", async () => {
  const timing = createBrowserTiming();
  const end = timing.begin();
  await timing.call("browser_read", async () => page);
  assert.equal(end(), null);
});

test("a reply's time is split into the browser, the user's Allow and the rest", async () => {
  let clock = 0;
  const timing = createBrowserTiming(() => clock);
  timing.set(true);
  const end = timing.begin();
  clock = 3000; // the model, before its first call
  await timing.call("browser_open", async () => {
    await timing.asking(async () => (clock += 2000));
    clock += 1000;
    return page;
  });
  clock += 4000;
  await timing.call("browser_screenshot", async () => ((clock += 500), { content: [{ type: "image", data: "A".repeat(4096) }] }));
  clock += 500;
  const report = end()!;
  assert.match(report, /11\.0 s in all\. Model and everything else 7\.5 s \(68%\), browser 1\.5 s, waiting for your Allow 2\.0 s\./);
  assert.match(report, /2 browser calls, 2 KB of text and 3 KB of pictures/);
  assert.match(report, /1\. after 3\.0 s: browser_open took 1\.0 s, sent back 2 KB/);
  assert.match(report, /2\. after 4\.0 s: browser_screenshot took 0\.5 s/);
  assert.match(report, /then 0\.5 s to finish the reply/);
});

test("a reply without the browser says nothing, and two calls at once are not counted twice", async () => {
  let clock = 0;
  const timing = createBrowserTiming(() => clock);
  timing.set(true);
  assert.equal(timing.begin()(), null);
  const end = timing.begin();
  let finish = () => {};
  const first = timing.call("browser_wait", () => new Promise<typeof page>((r) => (finish = () => r(page))));
  const second = timing.call("browser_read", async () => page);
  await second;
  clock = 1000;
  finish();
  await first;
  assert.match(end()!, /1\.0 s in all\. Model and everything else 0\.0 s \(0%\), browser 1\.0 s/);
});
