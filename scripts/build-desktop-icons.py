#!/usr/bin/env python3
"""Draw the desktop app's icons from app/public/favicon.svg.

    python3 scripts/build-desktop-icons.py

Needs `pip install cairosvg pillow`. The two files it writes are checked
in, so this only has to be run again when the logo changes:

- standalone/icons/gramps-connect-desktop.icns (macOS)
- standalone/icons/gramps-connect-desktop.ico (Windows)

The Linux packages use app/public/apple-touch-icon.png instead.
"""

import io
from pathlib import Path

import cairosvg
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SVG = (ROOT / "app/public/favicon.svg").read_bytes()
OUT = ROOT / "standalone/icons"

# Apple's icon grid: the tile fills 824 of 1024 pixels. Without the margin
# the icon looks bigger than its neighbours in the Dock.
MAC_TILE = 824 / 1024


def draw(size: int, tile: float = 1.0) -> Image.Image:
    """The logo at `size` pixels, its tile filling `tile` of the width."""
    inner = round(size * tile)
    inner -= (size - inner) % 2  # the same margin on both sides
    png = cairosvg.svg2png(bytestring=SVG, output_width=inner, output_height=inner)
    image = Image.new("RGBA", (size, size))
    margin = (size - inner) // 2
    image.paste(Image.open(io.BytesIO(png)), (margin, margin))
    return image


def main() -> None:
    OUT.mkdir(exist_ok=True)
    # Every size is drawn from the SVG, not scaled down from the largest.
    mac = [draw(size, MAC_TILE) for size in (1024, 512, 256, 128, 64, 32, 16)]
    mac[0].save(OUT / "gramps-connect-desktop.icns", append_images=mac[1:])
    windows = [draw(size) for size in (256, 128, 64, 48, 32, 24, 16)]
    windows[0].save(
        OUT / "gramps-connect-desktop.ico",
        sizes=[image.size for image in windows],
        append_images=windows[1:],
    )


if __name__ == "__main__":
    main()
