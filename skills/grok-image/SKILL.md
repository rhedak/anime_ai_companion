---
name: grok-image
description: Make or edit a picture on Grok Imagine (grok.com/imagine), with or without reference pictures, and download it.
---

# A picture on Grok Imagine

Do the steps in order with the browser_* tools. Take one step, read the result, then the next. If a step fails twice, stop and tell the user what you saw.

Before you start, tell the user once: this uses their Grok allowance, and a site's terms may not allow automated use.

## 1. Know what to make
You need: what the picture shows, the shape (such as 9:16, 16:9, 3:4 or 1:1), and any reference pictures. Ask only for what is missing and matters.

## 2. Open
`browser_open` https://grok.com/imagine. If the page asks to sign in or to prove you are human, call `browser_ask_user` and wait. Never do either yourself.

## 3. Attach reference pictures (skip if there are none)
- A file must be inside the work folder. If it is elsewhere, copy it there first.
- Use `browser_upload` with the file's path. Do not click the + or Upload button: that opens a window you cannot use.
- Check that a small preview of each picture shows above the prompt box. They are called Image 1, Image 2, in the order you attached them.

## 4. Set the shape
After uploading, click the button by the prompt box that says Auto or a ratio, and pick the shape.

## 5. Write the prompt
Click the prompt box and `browser_type` one description:
- With references, say what each is for: "Image 1 shows the character: keep her face, hair and clothes."
- Then the scene: place, light, what she does, the style.
- For an edit, name one change and say what to keep: "Keep everything else exactly as it is."
- End with "No text in the picture."

## 6. Submit once
Click the arrow at the right of the prompt box, or press Enter. Never submit twice for one picture. Then `browser_wait` with forNewImage=true, up to three times.

## 7. Download
1. Open the new picture if it is not already open.
2. Click the download icon (an arrow pointing down) at the bottom of the panel on the right.
3. No download icon? The panel is folded away in a narrow window: click the button with sliders at the top right, then `browser_find` "download".
4. After the click, call `browser_download`. It returns where the file was saved.
5. Copy the file into the work folder if the user wants it there.

## 8. Report
Say where the file is and what you see in the picture, including what is wrong with it (hands, clothes, text, likeness). Offer one specific fix.
