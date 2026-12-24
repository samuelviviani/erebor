"""The console's screenshots (terminal-*.png), drawn from the real screens of `erebor-tui`.
Run from anywhere: python3 docs/screenshots/terminal.py (needs cargo and Google Chrome on macOS).
"""
import html, json, os, subprocess, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
CW, CH, PAD, BAR = 9.03, 18, 20, 38  # Menlo 15px: one cell
FG, BG = "#e4e9f0", "#0d1015"
COLOURS = {
    "Reset": FG, "Black": "#1b2028", "White": "#ffffff", "Gray": "#aeb8c5", "DarkGray": "#7d8896",
    "Red": "#ff8276", "LightRed": "#ff8276", "Green": "#86cfa4", "LightGreen": "#86cfa4",
    "Yellow": "#ffc266", "LightYellow": "#ffc266", "Blue": "#8ab0ff", "LightBlue": "#8ab0ff",
    "Cyan": "#7fd0e0", "LightCyan": "#7fd0e0", "Magenta": "#cdc8e4", "LightMagenta": "#cdc8e4",
}


def colour(c: str) -> str:
    """A ratatui colour as CSS: a name, or a number of the 256-colour palette."""
    if not c.isdigit():
        return COLOURS[c]
    n = int(c)
    if n >= 232:
        return f"rgb({8 + 10 * (n - 232)} {8 + 10 * (n - 232)} {8 + 10 * (n - 232)})"
    level = lambda v: v and 55 + 40 * v
    return f"rgb({level((n - 16) // 36)} {level((n - 16) // 6 % 6)} {level((n - 16) % 6)})"


def page(rows) -> tuple[str, int, int]:
    out = []
    for y, row in enumerate(rows):
        for x, (ch, fg, bg, bold, rev) in enumerate(row):
            ink, back = colour(fg), None if bg == "Reset" else colour(bg)
            if rev:
                ink, back = back or BG, ink
            if ch == " " and not back:
                continue
            style = f"left:{x * CW:.2f}px;top:{y * CH}px;color:{ink}" + (f";background:{back}" if back else "") + (";font-weight:700" if bold else "")
            out.append(f'<i style="{style}">{html.escape(ch)}</i>')
    w, h = round(len(rows[0]) * CW + 2 * PAD), len(rows) * CH + 2 * PAD + BAR
    dots = "".join(f'<b style="left:{16 + i * 20}px;background:{c}"></b>' for i, c in enumerate(("#ff5f57", "#febc2e", "#28c840")))
    return f"""<!doctype html><meta charset=utf-8><style>
*{{margin:0;box-sizing:border-box}}body{{width:{w}px;height:{h}px;background:{BG};position:relative;overflow:hidden}}
header{{height:{BAR}px;background:#171c24;border-bottom:1px solid #252c37;text-align:center;font:500 13px/{BAR}px -apple-system,sans-serif;color:#9ba7b6}}
b{{position:absolute;top:13px;width:12px;height:12px;border-radius:50%}}main{{position:absolute;left:{PAD}px;top:{BAR + PAD}px}}
i{{position:absolute;width:{CW + 0.05}px;height:{CH}px;font:normal 15px/{CH}px Menlo,monospace;white-space:pre}}
</style><header>{dots}erebor</header><main>{"".join(out)}</main>""", w, h


with tempfile.TemporaryDirectory() as d:
    subprocess.run(["cargo", "test", "-q", "-p", "erebor-tui", "screenshots", "--", "--ignored"], cwd=ROOT, env={**os.environ, "EREBOR_SHOTS": d}, check=True)
    for f in sorted(Path(d).glob("*.json")):
        body, w, h = page(json.loads(f.read_text()))
        src = f.with_suffix(".html")
        src.write_text(body)
        out = ROOT / f"docs/screenshots/terminal-{f.stem}.png"
        subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={d}/chrome", "--force-device-scale-factor=2", f"--window-size={w},{h}", f"--screenshot={out}", f"file://{src}"], check=True, capture_output=True)
        print(out.name, w, h)
