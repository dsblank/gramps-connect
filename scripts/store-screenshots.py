#!/usr/bin/env python3
"""Make the Gramplet Store's published pictures from each entry's screenshot.

    python3 scripts/store-screenshots.py            # every entry
    python3 scripts/store-screenshots.py islands    # just these

For each gramplet-store/source/<id>/screenshot.png this writes two WebP files:

    gramplet-store/screenshots/<id>-<hash>-small.webp   on the Store card
    gramplet-store/screenshots/<id>-<hash>.webp         after clicking it

<hash> is the start of the screenshot's own SHA-256, so a changed screenshot
gets new addresses (no stale copy from a cache), and the catalog build
(app/scripts/build-gramplet-catalog.mjs) can tell when this wasn't run again.
It isn't part of that build because WebP files can differ between computers,
and CI fails when a rebuild comes out different from what was committed.

Needs Pillow (pip install Pillow).
"""
import hashlib
import sys
from pathlib import Path

from PIL import Image

STORE = Path(__file__).resolve().parent.parent / "gramplet-store"
OUT = STORE / "screenshots"
SMALL_WIDTH = 960
FULL_WIDTH = 2400


def shrink(image, width):
    if image.width <= width:
        return image
    return image.resize((width, round(image.height * width / image.width)), Image.Resampling.LANCZOS)


def main():
    wanted = sys.argv[1:]
    for slug in wanted:
        if not (STORE / "source" / slug / "screenshot.png").is_file():
            sys.exit(f"gramplet-store/source/{slug}/screenshot.png: not found")
    OUT.mkdir(exist_ok=True)
    for source in sorted((STORE / "source").glob("*/screenshot.png")):
        slug = source.parent.name
        if wanted and slug not in wanted:
            continue
        digest = hashlib.sha256(source.read_bytes()).hexdigest()[:8]
        full = OUT / f"{slug}-{digest}.webp"
        small = OUT / f"{slug}-{digest}-small.webp"
        if full.exists() and small.exists():
            continue
        # The build removes the pictures of an older screenshot.
        image = Image.open(source).convert("RGB")
        shrink(image, FULL_WIDTH).save(full, "WEBP", quality=88, method=6)
        shrink(image, SMALL_WIDTH).save(small, "WEBP", quality=82, method=6)
        print(f"{slug}: {small.stat().st_size // 1024} KB small, {full.stat().st_size // 1024} KB full")


if __name__ == "__main__":
    main()
