"""GitHub social preview (1280x640) from the brand mark and the dark dashboard screenshot.
Run from the repository root: python3 brand/social-preview.py (needs rsvg-convert, Pillow and
macOS's Helvetica Neue). Upload the result in the repository's Settings > Social preview.
"""
import subprocess, tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
W, H = 1280, 640
BG, GOLD, INK, MUTED = (7, 8, 10), (230, 169, 60), (244, 244, 245), (150, 150, 158)
FONT = "/System/Library/Fonts/HelveticaNeue.ttc"


def mark(width: int) -> Image.Image:
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "m.png"
        subprocess.run(["rsvg-convert", "-w", str(width), str(ROOT / "brand/erebor-mark-dark.svg"), "-o", str(p)], check=True)
        return Image.open(p).convert("RGBA")


def font(size: int, bold: bool) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT, size, index=1 if bold else 0)


im = Image.new("RGBA", (W, H), BG)
glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
ImageDraw.Draw(glow).ellipse((-160, -220, 620, 560), fill=(*GOLD, 46))
im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(140)))

# The app, cropped by the right edge, with rounded corners and a hairline border.
shot = Image.open(ROOT / "docs/screenshots/dashboard-dark.png").convert("RGBA")
shot = shot.resize((900, round(900 * shot.height / shot.width)), Image.LANCZOS).crop((0, 0, 900, 520))
mask = Image.new("L", shot.size, 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, *shot.size), radius=22, fill=255)
frame = Image.new("RGBA", shot.size, (0, 0, 0, 0))
frame.paste(shot, (0, 0), mask)
ImageDraw.Draw(frame).rounded_rectangle((0, 0, shot.width - 1, shot.height - 1), radius=22, outline=(255, 255, 255, 34), width=2)
im.alpha_composite(frame, (600, 60))

im.alpha_composite(mark(132), (80, 120))
d = ImageDraw.Draw(im)
d.text((80, 290), "Erebor", font=font(96, True), fill=INK)
d.text((84, 408), "Cryptocurrency mining,", font=font(34, False), fill=MUTED)
d.text((84, 450), "simplified.", font=font(34, False), fill=MUTED)
d.text((84, 530), "Local-first  ·  Non-custodial  ·  No account", font=font(22, False), fill=GOLD)

im.convert("RGB").save(ROOT / "brand/social-preview.png", optimize=True)
