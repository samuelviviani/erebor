"""Installer artwork from the brand marks (needs rsvg-convert and Pillow).
Run from the repository root: python3 brand/installer-art.py

- Windows (NSIS): welcome/finish sidebar 164x314 and page header 150x57, 24-bit BMP.
- macOS (DMG): window background 660x400, the arrow from Erebor to Applications.

No text in the images: the installer and Finder write it in the system's language, and
no font needs to be shipped or licensed.
"""
import subprocess, tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "apps/desktop/src-tauri/installer"
BG_DARK, BG_LIGHT = (7, 8, 10), (245, 245, 247)
GOLD = (230, 169, 60)


def mark(variant: str, width: int) -> Image.Image:
    """The Erebor mark (`dark`: cream ink for dark backgrounds, `light`: navy ink)."""
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "m.png"
        subprocess.run(["rsvg-convert", "-w", str(width), str(ROOT / f"brand/erebor-mark-{variant}.svg"), "-o", str(p)], check=True)
        return Image.open(p).convert("RGBA")


def glow(size, centre, radius, colour, strength):
    """A soft round light: the gold of the mark, faint."""
    g = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(g)
    x, y = centre
    d.ellipse((x - radius, y - radius, x + radius, y + radius), fill=(*colour, strength))
    return g.filter(ImageFilter.GaussianBlur(radius / 2))


def vertical(size, top, bottom):
    w, h = size
    im = Image.new("RGB", size)
    for y in range(h):
        t = y / max(1, h - 1)
        im.paste(tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)), (0, y, w, y + 1))
    return im


def sidebar():
    size = (164, 314)
    im = vertical(size, (18, 19, 23), BG_DARK).convert("RGBA")
    im.alpha_composite(glow(size, (82, 118), 70, GOLD, 70))
    m = mark("dark", 108)
    im.alpha_composite(m, ((size[0] - m.width) // 2, 118 - m.height // 2))
    # A thin gold rule near the bottom, like the app's accents.
    d = ImageDraw.Draw(im)
    d.line((58, 272, 106, 272), fill=(*GOLD, 160), width=1)
    im.convert("RGB").save(OUT / "nsis-sidebar.bmp")


def header():
    size = (150, 57)
    im = Image.new("RGBA", size, (255, 255, 255, 255))
    m = mark("light", 46)
    im.alpha_composite(m, (size[0] - m.width - 10, (size[1] - m.height) // 2))
    im.convert("RGB").save(OUT / "nsis-header.bmp")


def dmg():
    """Light, so Finder's icon labels stay readable; drawn at 4x, then scaled down."""
    s = 4
    size = (660 * s, 400 * s)
    im = vertical(size, (250, 250, 252), (236, 236, 240)).convert("RGBA")
    im.alpha_composite(glow(size, (330 * s, 200 * s), 150 * s, GOLD, 28))
    d = ImageDraw.Draw(im)
    # Arrow from the app (x 180) to Applications (x 480), between the icons.
    y, x0, x1 = 200 * s, 262 * s, 398 * s
    ink = (134, 134, 139, 255)
    d.line((x0, y, x1 - 14 * s, y), fill=ink, width=5 * s)
    d.polygon([(x1, y), (x1 - 22 * s, y - 14 * s), (x1 - 22 * s, y + 14 * s)], fill=ink)
    im = im.resize((660, 400), Image.LANCZOS)
    im.convert("RGB").save(OUT / "dmg-background.png")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    sidebar()
    header()
    dmg()
    print(f"wrote {OUT}")
