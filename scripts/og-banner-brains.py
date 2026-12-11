"""Repaints the line of brain names on the link-preview banner (site/assets/og-banner.jpg), which has no other source.

The background there is flat, so the line is covered and written again. Needs Pillow and the Avenir Next of macOS:
    python3 scripts/og-banner-brains.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

BRAINS = ["Claude Code", "Grok", "Antigravity/Gemini", "opencode", "Ollama"]
ORANGE = (240, 147, 74)
path = Path(__file__).resolve().parent.parent / "site/assets/og-banner.jpg"

banner = Image.open(path).convert("RGB")
draw = ImageDraw.Draw(banner)
draw.rectangle((40, 158, 940, 191), fill=banner.getpixel((8, 8)))  # the background, from an empty corner
font = ImageFont.truetype("/System/Library/Fonts/Avenir Next.ttc", 26, index=2)  # Demi Bold
draw.text((62, 184), "  ·  ".join(BRAINS), font=font, fill=ORANGE, anchor="ls")
banner.save(path, quality=92, subsampling=0)
print("wrote", path)
