// One entry per site: the steps of "upload a picture, send a prompt, wait, get the result". Selectors for ChatGPT and Grok are the ones the
// earlier script-driven spike recorded (docs/pack-studio.md); Gemini's follow the Chrome recipe (src/studio/chrome-backend.ts) and are the
// least certain. A step that times out is a result too: the screenshot shows what the page looked like.
const { Stop } = require("./page.cjs");

/** Waits for a picture address that stays the same for a few polls (sites swap in previews while drawing). */
async function settled(page, textBefore, probe, ms = 180_000) {
  let last = null;
  let same = 0;
  return page.until(
    "the finished picture",
    async () => {
      const src = await probe();
      if (!src) {
        const refused = await page.refusal(textBefore);
        if (refused) throw new Stop("refused", refused);
        return null;
      }
      same = src === last ? same + 1 : 0;
      last = src;
      return same >= 3 ? src : null;
    },
    ms,
    1500,
  );
}

const signedIn = (page) =>
  page.until(
    "the page to be ready",
    async () => {
      const s = await page.guard();
      if (s.signedOut) throw new Stop("signed-out", "the page still offers to sign in: run `signin` first");
      return true;
    },
    20_000,
  );

const SITES = {
  chatgpt: {
    url: "https://chatgpt.com/",
    async run({ page, step, file, prompt }) {
      const box = '#prompt-textarea, [contenteditable=true][role=textbox], form [contenteditable=true], textarea[placeholder*="Ask" i], textarea[aria-label*="Ask" i], textarea[aria-label*="Chat" i]';
      await step("open", async () => {
        await page.until("the prompt box", () => page.find(box));
        await signedIn(page);
      });
      await step("upload", () => page.upload(file, ['input[type=file][aria-label="Attach photos"]', "form input[type=file]"]));
      const before = await page.evaluate(() => document.body.innerText);
      await step("prompt", async () => {
        await page.click("the prompt box", box);
        await page.type(`Create an image: ${prompt}`);
        await page.enter();
      });
      const src = await step("generate", () =>
        settled(page, before, () =>
          page.evaluate(() => {
            const i = [...document.querySelectorAll('[data-testid="generated-image-gallery"] img, img[alt^="Generated image"]')].at(-1);
            return i && i.complete && i.naturalWidth >= 256 ? i.src : null;
          }),
        ),
      );
      return step("download", () => page.read(src));
    },
  },

  grok: {
    url: "https://grok.com/imagine",
    async run({ page, step, file, prompt }) {
      const box = ".ProseMirror[contenteditable=true]";
      await step("open", async () => {
        await page.until("the prompt box", () => page.find(box));
        await signedIn(page);
        const mode = await page.find("button[role=radio][aria-label=Image]");
        if (mode && mode.checked !== "true") await page.clickAt(mode);
      });
      await step("upload", () => page.upload(file, ["form input[type=file][name=files]", "input[type=file]"]));
      const before = await page.evaluate(() => document.body.innerText);
      await step("prompt", async () => {
        await page.click("the prompt box", box);
        await page.type(prompt);
        await page.enter();
      });
      const src = await step("generate", () =>
        settled(page, before, () =>
          page.evaluate(() => {
            const id = /\/imagine\/post\/([^/?#]+)/.exec(location.pathname)?.[1];
            if (!id) return null;
            const i = [...document.images].find((i) => i.src.includes(`/generated/${id}/image`));
            return i && i.complete && i.naturalWidth >= 256 ? i.src : null;
          }),
        ),
      );
      return step("download", () => page.read(src));
    },
  },

  gemini: {
    url: "https://gemini.google.com/app",
    async run({ page, step, file, prompt, download }) {
      const box = "rich-textarea [contenteditable=true], div[contenteditable=true][role=textbox]";
      const plus = /upload and tools|upload file menu/;
      await step("open", async () => {
        await page.until("the prompt box", () => page.find(box));
        await signedIn(page);
      });
      await step("image mode", async () => {
        await page.click("the + button", "button", plus);
        await page.click('"Create image"', '[role^=menuitem], button', /create image/);
      });
      await step("upload", async () => {
        await page.click("the + button", "button", plus);
        await page.upload(file, ["input[type=file]"]);
      });
      const before = await page.evaluate(() => document.body.innerText);
      await step("prompt", async () => {
        await page.click("the prompt box", box);
        await page.type(prompt);
        await page.enter();
      });
      const button = await step("generate", () =>
        page.until(
          "the download button",
          async () => {
            const found = await page.find("button", /download full[- ]size/);
            if (found) return found;
            const refused = await page.refusal(before);
            if (refused) throw new Stop("refused", refused);
            return null;
          },
          180_000,
          1500,
        ),
      );
      return step("download", () => download(() => page.clickAt(button)));
    },
  },
};

module.exports = { SITES };
