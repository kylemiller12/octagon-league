#!/usr/bin/env python3
"""Draw the Octagon League app icons."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "client" / "public"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def octagon(draw, box, outline, width):
    left, top, right, bottom = box
    cut = (right - left) * 0.29
    points = [
        (left + cut, top),
        (right - cut, top),
        (right, top + cut),
        (right, bottom - cut),
        (right - cut, bottom),
        (left + cut, bottom),
        (left, bottom - cut),
        (left, top + cut),
    ]
    draw.polygon(points, outline=outline)
    # Pillow's polygon outline width needs a line loop.
    draw.line(points + [points[0]], fill=outline, width=width, joint="curve")


def render(size, dest):
    image = Image.new("RGB", (size, size), "#070708")
    draw = ImageDraw.Draw(image)
    margin = int(size * 0.12)
    octagon(draw, (margin, margin, size - margin, size - margin), "#ff2d2d", max(4, size // 48))
    inner = int(size * 0.18)
    octagon(draw, (inner, inner, size - inner, size - inner), "#e6c15a", max(2, size // 96))
    top_font = ImageFont.truetype(FONT, int(size * 0.11))
    bottom_font = ImageFont.truetype(FONT, int(size * 0.11))
    for text, font, fill, y in (
        ("OCTAGON", top_font, "#f6f1e7", 0.40),
        ("LEAGUE", bottom_font, "#e6c15a", 0.54),
    ):
        box = draw.textbbox((0, 0), text, font=font)
        width = box[2] - box[0]
        height = box[3] - box[1]
        draw.text(((size - width) / 2, size * y - height / 2), text, font=font, fill=fill)
    image.save(dest, "PNG")


if __name__ == "__main__":
    render(192, OUT / "icon-192.png")
    render(512, OUT / "icon-512.png")
    print("wrote icons")
