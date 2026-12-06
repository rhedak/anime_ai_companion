// Stand-in pages for `selftest`, on loopback: each has just the elements its site's steps look for, so the steps and the driver can be
// checked without touching a real site or an account. Passing here says nothing about what the real sites do.
const http = require("node:http");

// 1 x 1 PNG scaled up by the page; the steps ask for naturalWidth >= 256, so it is an SVG with a real size.
const PICTURE = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#c33"/></svg>');

const page = (body, script) => `<!doctype html><meta charset="utf-8"><title>fake</title><body>${body}<script>
const $ = (s) => document.querySelector(s);
const send = (done) => $("[contenteditable]").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  if (!$("input[type=file]")?.files.length || !e.target.innerText.trim() || !e.isTrusted) return (document.body.append("cannot generate: missing input"));
  setTimeout(done, 500);
});
const img = (src) => { const i = new Image(); i.src = src; return i; };
${script}</script>`;

const PAGES = {
  "/chatgpt": page(
    `<form><input type="file" aria-label="Attach photos" hidden><div contenteditable="true" role="textbox" style="border:1px solid">&nbsp;</div></form>`,
    `send(() => { const d = document.createElement("div"); d.dataset.testid = "generated-image-gallery"; d.append(img("/picture.svg")); document.body.append(d); });`,
  ),
  "/grok": page(
    `<button role="radio" aria-label="Image" aria-checked="false">Image</button><form><input type="file" name="files" hidden><div class="ProseMirror" contenteditable="true" style="border:1px solid">&nbsp;</div></form>`,
    `$("[role=radio]").onclick = (e) => e.target.setAttribute("aria-checked", "true");
     send(() => { if ($("[role=radio]").getAttribute("aria-checked") !== "true") return; history.pushState(null, "", "/imagine/post/abc123"); document.body.append(img("/generated/abc123/image.jpg")); });`,
  ),
  "/gemini": page(
    `<button aria-label="Upload and tools">+</button><div id="menu"></div><rich-textarea><div contenteditable="true" role="textbox" style="border:1px solid">&nbsp;</div></rich-textarea>`,
    `$("[aria-label]").onclick = () => { if (!$("#menu").innerHTML) $("#menu").innerHTML = '<button role="menuitem">Create image</button><input type="file" hidden>'; };
     send(() => { const b = document.createElement("button"); b.setAttribute("aria-label", "Download full size image"); b.textContent = "Download";
       b.onclick = () => { const a = document.createElement("a"); a.href = "/picture.svg"; a.download = "Gemini_Generated_Image_x.svg"; a.click(); }; document.body.append(b); });`,
  ),
  "/challenge": `<!doctype html><title>Just a moment...</title><body>Verify you are human`,
  "/refusal": page(
    `<form><input type="file" aria-label="Attach photos" hidden><div contenteditable="true" role="textbox" style="border:1px solid">&nbsp;</div></form>`,
    `send(() => document.body.append("You're out of images for today."));`,
  ),
};

function serve() {
  const server = http.createServer((req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/picture.svg" || path.startsWith("/generated/")) {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      return res.end(PICTURE);
    }
    res.writeHead(PAGES[path] ? 200 : 404, { "content-type": "text/html" });
    res.end(PAGES[path] ?? "not found");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

module.exports = { serve, PICTURE };
