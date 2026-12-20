#!/usr/bin/env python3
"""How much of Gramps Connect each language covers, as a chart for the wiki.

For every language the app can be shown in (app/public/lang/index.json,
except British English, which reads the English text), it counts:

- App's own text: the app's sentences, buttons and help, from the
  language's app catalog or Gramps Web's (node scripts/i18n-extract.mjs
  --status).
- Gramps words: the words the app shares with Gramps (Person, Birth,
  Cancel...), from Gramps' own translation.
- Dates: whether dates can be typed and shown in the language
  (packages/gramps-date).
- Story editor: whether the story editor speaks it (packages/story).
- Gramplet Store: each Store entry's name and description, and each
  Gramplet's help page.
- Wiki pages / up to date: English wiki pages with a translation, and how
  many of those match the current English page.

Writes images/translation-status.svg into the wiki checkout and prints the
numbers as a table.

    python3 scripts/translation-status.py
    python3 scripts/translation-status.py --wiki ../other-wiki-checkout
"""

import argparse
import datetime
import importlib.util
import json
import re
import subprocess
from html import escape
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LEFT_OUT = {"en_GB"}

COLUMNS = [
    ("own", "App's own text"),
    ("gramps", "Gramps words"),
    ("dates", "Dates"),
    ("story", "Story editor"),
    ("store", "Gramplet Store"),
    ("wiki", "Wiki pages"),
    ("wiki_current", "Wiki up to date"),
]

# Shorter than Intl's "Chinese (Hong Kong SAR China)".
NAMES = {
    "zh_CN": "Chinese, Simplified",
    "zh_TW": "Chinese, Traditional (Taiwan)",
    "zh_HK": "Chinese, Traditional (Hong Kong)",
}

# One blue, light to dark, each step clear of the white page and of the
# next; the text on each keeps at least 4.5:1 contrast.
BINS = [  # (lowest percent, fill, text)
    (95, "#0e3d7e", "#ffffff"),
    (75, "#1b64be", "#ffffff"),
    (50, "#257de0", "#000000"),
    (25, "#519ced", "#000000"),
    (0.01, "#84b9f3", "#000000"),
]
EMPTY_FILL, EMPTY_TEXT = "#f1f3f5", "#6b7280"
INK, MUTED, SURFACE = "#1f2328", "#59636e", "#ffffff"


def load_sync_module():
    spec = importlib.util.spec_from_file_location("sync_wiki", REPO_ROOT / "scripts" / "sync-wiki-translations.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def app_status() -> dict:
    out = subprocess.run(
        ["node", "scripts/i18n-extract.mjs", "--status"], cwd=REPO_ROOT, check=True, capture_output=True, text=True
    ).stdout
    return json.loads(out)


def date_languages() -> set[str]:
    text = (REPO_ROOT / "packages" / "gramps-date" / "src" / "locales" / "available.generated.ts").read_text()
    return set(re.findall(r'^\s*"([A-Za-z_]+)": \(\) =>', text, re.M)) | {"en"}


def story_languages() -> set[str]:
    folder = REPO_ROOT / "packages" / "story" / "src" / "editor" / "translations"
    return {p.stem for p in folder.glob("*.ts") if p.stem != "index"}


def store_counts(lang: str) -> tuple[int, int]:
    done = total = 0
    for manifest_path in sorted((REPO_ROOT / "gramplet-store" / "source").glob("*/manifest.json")):
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        total += 1
        done += lang in manifest.get("translations", {})
        if (manifest_path.parent / "README.md").exists():
            total += 1
            done += (manifest_path.parent / f"README.{lang}.md").exists()
    return done, total


def wiki_counts(sync, langs: set[str]) -> dict[str, tuple[int, int, int]]:
    locales = sync.available_locales()
    pages = [p for p in sync.english_pages(locales) if p not in sync.SPECIAL_PAGES]
    counts = {lang: [0, 0] for lang in langs}
    for page in pages:
        en_hash = sync.content_hash(sync.WIKI_DIR / f"{page}.md")
        for lang, path in sync.translations_for(page, locales).items():
            if lang in counts:
                counts[lang][0] += 1
                counts[lang][1] += sync.marker_sha(path) == en_hash
    return {lang: (done, current, len(pages)) for lang, (done, current) in counts.items()}


def gather(sync) -> list[dict]:
    status = app_status()
    langs = [lang for lang in status if lang not in LEFT_OUT]
    dates, story = date_languages(), story_languages()
    wiki = wiki_counts(sync, set(langs))
    rows = []
    for lang in langs:
        done, current, pages = wiki[lang]
        rows.append({
            "lang": lang,
            "name": NAMES.get(lang, status[lang]["name"]),
            "own": tuple(status[lang]["own"]),
            "gramps": tuple(status[lang]["gramps"]),
            "dates": (int(lang in dates), 1),
            "story": (int(lang in story), 1),
            "store": store_counts(lang),
            "wiki": (done, pages),
            "wiki_current": (current, pages),
        })
    return sorted(rows, key=lambda r: r["name"])


def percent(cell: tuple[int, int]) -> float:
    done, total = cell
    return 100 * done / total if total else 0


def label(cell: tuple[int, int], yes_no: bool) -> str:
    value = percent(cell)
    if value == 0:
        return "–"
    if yes_no:
        return "yes"
    if value < 1:
        return "<1%"
    if value > 99 and cell[0] < cell[1]:
        return ">99%"
    return f"{round(value)}%"


def colors(value: float) -> tuple[str, str]:
    for lowest, fill, text in BINS:
        if value >= lowest:
            return fill, text
    return EMPTY_FILL, EMPTY_TEXT


def svg(rows: list[dict], today: str) -> str:
    name_w, cell_w, cell_h, gap = 230, 96, 22, 2
    top, left = 92, 16
    width = left + name_w + len(COLUMNS) * (cell_w + gap) + 14
    table_bottom = top + len(rows) * (cell_h + gap)
    height = table_bottom + 64
    font = 'font-family="-apple-system, BlinkMacSystemFont, \'Segoe UI\', Helvetica, Arial, sans-serif"'
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" {font}>',
        f'<title>How much of Gramps Connect each language covers, {today}</title>',
        f'<rect width="{width}" height="{height}" fill="{SURFACE}"/>',
        f'<text x="{left}" y="28" font-size="17" font-weight="600" fill="{INK}">How much of Gramps Connect each language covers</text>',
        f'<text x="{left}" y="48" font-size="12" fill="{MUTED}">Share of each part that is translated, as of {today}. – means none yet.</text>',
    ]
    for i, (_, title) in enumerate(COLUMNS):
        x = left + name_w + i * (cell_w + gap) + cell_w / 2
        out.append(f'<text x="{x}" y="{top - 10}" font-size="12" font-weight="600" fill="{INK}" text-anchor="middle">{escape(title)}</text>')
    for r, row in enumerate(rows):
        y = top + r * (cell_h + gap)
        out.append(f'<text x="{left}" y="{y + 15}" font-size="12" fill="{INK}">{escape(row["name"])} '
                   f'<tspan fill="{MUTED}">{row["lang"]}</tspan></text>')
        for i, (key, _) in enumerate(COLUMNS):
            cell = row[key]
            fill, ink = colors(percent(cell))
            x = left + name_w + i * (cell_w + gap)
            out.append(f'<rect x="{x}" y="{y}" width="{cell_w}" height="{cell_h}" rx="3" fill="{fill}"/>')
            out.append(f'<text x="{x + cell_w / 2}" y="{y + 15}" font-size="12" fill="{ink}" text-anchor="middle">'
                       f'{escape(label(cell, key in ("dates", "story")))}</text>')
    # Legend: one swatch per step, lightest first.
    y = table_bottom + 22
    x = left
    names = ["95–100%", "75–94%", "50–74%", "25–49%", "under 25%"]
    steps = [(EMPTY_FILL, "none")] + [(fill, name) for (_, fill, _), name in reversed(list(zip(BINS, names)))]
    for fill, text in steps:
        out.append(f'<rect x="{x}" y="{y}" width="14" height="14" rx="3" fill="{fill}"/>')
        out.append(f'<text x="{x + 20}" y="{y + 11.5}" font-size="12" fill="{MUTED}">{text}</text>')
        x += 20 + len(text) * 7 + 18
    out.append(f'<text x="{left}" y="{y + 36}" font-size="11" fill="{MUTED}">'
               "Made by scripts/translation-status.py in the gramps-connect repository.</text>")
    out.append("</svg>")
    return "\n".join(out) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--wiki", type=Path, help="wiki checkout (default ../gramps-connect.wiki)")
    args = parser.parse_args()
    sync = load_sync_module()
    if args.wiki:
        sync.WIKI_DIR = args.wiki.resolve()
    rows = gather(sync)
    today = datetime.date.today().isoformat()
    target = sync.WIKI_DIR / "images" / "translation-status.svg"
    target.write_text(svg(rows, today), encoding="utf-8")
    print(f"{'language':34}" + "".join(f"{title[:14]:>16}" for _, title in COLUMNS))
    for row in rows:
        cells = "".join(f"{label(row[k], k in ('dates', 'story')):>16}" for k, _ in COLUMNS)
        print(f"{row['name'] + ' ' + row['lang']:34}{cells}")
    print(f"wrote {target}")


if __name__ == "__main__":
    main()
