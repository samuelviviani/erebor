"""The Erebor logo: a pickaxe cracking a mountain. One colour, on a near-black app icon.
Writes the brand SVGs and every app icon (needs rsvg-convert, Pillow and macOS's iconutil).
Run from anywhere: uv run --no-project --with pillow python brand/logo.py

The app draws the same shapes in apps/desktop/src/components/Logo.tsx (animated at launch):
change them together. The menu bar glyph is erebor-tray.svg.
"""
import io, subprocess, tempfile
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "apps/desktop/src-tauri/icons"
WHITE, INK = "#FFFFFF", "#0D1015"  # INK: the app's dark background, the ink on light pages
BOX, CENTRE = "0 -36 880 880", (440, 404)

ROUND = 'stroke-linejoin="round" stroke-linecap="round"'
MOUNTAIN = "M50 806 L312 451 L420 590 L560 414 L830 806Z"
CRACK = "M568 406 L508 546 L592 622 L532 756"
SPARKS = "M742 358 L800 304 M776 458 L854 442"
PICK = "translate(468 138) rotate(52) scale(.92)"
HANDLE = "M0 -10 V560"
HEAD = "M-330 150 Q-190 -62 0 -62 Q190 -62 330 150 Q170 48 0 48 Q-170 48 -330 150Z"
COLLAR = 'x="-58" y="-86" width="116" height="152" rx="26"'


def mark(c: str, small=False) -> str:
    """The gaps are holes, so the mark sits on any background. `small`: no sparks, for 16-32 px."""
    hole = f'fill="#000" stroke="#000" {ROUND}'
    return f"""<defs>
<mask id="m" maskUnits="userSpaceOnUse" x="-100" y="-100" width="1100" height="1100"><rect x="-100" y="-100" width="1100" height="1100" fill="#fff"/><path d="{CRACK}" fill="none" stroke="#000" stroke-width="{48 if small else 36}" {ROUND}/><g transform="{PICK}"><path d="{HEAD}" {hole} stroke-width="{62 if small else 44}"/></g></mask>
<mask id="h" maskUnits="userSpaceOnUse" x="-500" y="-500" width="1200" height="1200"><rect x="-500" y="-500" width="1200" height="1200" fill="#fff"/><path d="{HEAD}" {hole} stroke-width="44"/></mask>
<mask id="c" maskUnits="userSpaceOnUse" x="-500" y="-500" width="1200" height="1200"><rect x="-500" y="-500" width="1200" height="1200" fill="#fff"/><rect {COLLAR} {hole} stroke-width="20"/></mask>
</defs>
<path d="{MOUNTAIN}" fill="{c}" stroke="{c}" stroke-width="56" {ROUND} mask="url(#m)"/>
{"" if small else f'<path d="{SPARKS}" stroke="{c}" stroke-width="38" {ROUND}/>'}
<g transform="{PICK}"><g mask="url(#h)"><path d="{HANDLE}" stroke="{c}" stroke-width="66" {ROUND}/></g><g mask="url(#c)"><path d="{HEAD}" fill="{c}" stroke="{c}" stroke-width="18" {ROUND}/></g><rect {COLLAR} fill="{c}"/></g>"""


def svg(box: str, body: str) -> str:
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}" role="img" aria-label="Erebor">\n{body}\n</svg>\n'


def icon(side=1024, small=False) -> str:
    """`side` 824: Apple's grid, with the margin macOS expects around an icon."""
    k = side / 1024 * (0.86 if small else 0.74)
    x, cx = (1024 - side) / 2, (425 if small else CENTRE[0])
    tile = f'<rect x="{x:g}" y="{x:g}" width="{side}" height="{side}" rx="{side * 0.225:g}" fill="{INK}"/>'
    return svg("0 0 1024 1024", f'{tile}\n<g transform="translate(512 512) scale({k:.4f}) translate({-cx} {-CENTRE[1]})">{mark(WHITE, small)}</g>')


def png(source: str, px: int) -> Image.Image:
    out = subprocess.run(["rsvg-convert", "-w", str(px), "-h", str(px)], input=source.encode(), capture_output=True, check=True)
    return Image.open(io.BytesIO(out.stdout)).convert("RGBA")


def app_icon(px: int, side=1024) -> Image.Image:
    return png(icon(side, small=px <= 32), px)


if __name__ == "__main__":
    for name, c in (("dark", WHITE), ("light", INK)):
        (ROOT / f"brand/erebor-mark-{name}.svg").write_text(svg(BOX, mark(c)))
    (ROOT / "brand/erebor-app-icon.svg").write_text(icon())
    app_icon(1024).save(ROOT / "brand/app-icon.png", optimize=True)
    for name, px in (("32x32", 32), ("64x64", 64), ("128x128", 128), ("128x128@2x", 256), ("icon", 512)):
        app_icon(px).save(ICONS / f"{name}.png", optimize=True)
    sizes = [256, 128, 64, 48, 32, 24, 16]
    first, *rest = [app_icon(s) for s in sizes]
    first.save(ICONS / "icon.ico", sizes=[(s, s) for s in sizes], append_images=rest)
    with tempfile.TemporaryDirectory() as d:
        s = Path(d) / "icon.iconset"
        s.mkdir()
        for px in (16, 32, 128, 256, 512):
            app_icon(px, 824).save(s / f"icon_{px}x{px}.png")
            app_icon(px * 2, 824).save(s / f"icon_{px}x{px}@2x.png")
        subprocess.run(["iconutil", "-c", "icns", str(s), "-o", str(ICONS / "icon.icns")], check=True)
