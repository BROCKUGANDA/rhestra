"""Rasterize the RHESTRA symbol geometry to PNG and ICO favicons.

Draws the same fixed geometry as public/favicon.svg with Pillow, at several
resolutions, so the icon stays recognizable at 16, 32 and 48 px.
"""
import math
from PIL import Image, ImageDraw

OBSIDIAN = (8, 11, 19, 255)
OUTER = (153, 163, 181, 150)
VIOLET = (155, 135, 255, 255)
VIOLET_SOFT = (155, 135, 255, 80)
ION_SOFT = (109, 227, 255, 74)
GLACIER_SOFT = (143, 240, 208, 74)
PORCELAIN = (232, 234, 242, 255)
MIST_SOFT = (153, 163, 181, 160)


def draw_symbol(draw: ImageDraw.ImageDraw, s: float, offset: float) -> None:
    """Draw the RHESTRA symbol scaled by s and shifted by offset px."""
    o = offset

    def P(x, y):
        return (o + x * s, o + y * s)

    # Outer structure (hexagon)
    hex_pts = [P(24, 4.6), P(41, 14.4), P(41, 33.6), P(24, 43.4), P(7, 33.6), P(7, 14.4)]
    draw.polygon(hex_pts, outline=OUTER, width=max(1, int(round(1.8 * s))))

    # Three planes
    draw.polygon([P(24, 10.5), P(30.6, 26), P(17.4, 26)], fill=VIOLET_SOFT)
    draw.polygon([P(14.5, 32), P(21.5, 32), P(18, 37.8)], fill=ION_SOFT)
    draw.polygon([P(33.5, 32), P(26.5, 32), P(30, 37.8)], fill=GLACIER_SOFT)

    # Two opposing currents (approximate the beziers with arcs of points)
    def bezier(p0, p1, p2, p3, n=64):
        pts = []
        for i in range(n + 1):
            t = i / n
            mt = 1 - t
            x = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
            y = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
            pts.append(P(x, y))
        return pts

    w = max(1, int(round(2.1 * s)))
    cur_a = bezier(P(9, 31), P(16.5, 31), P(20, 24), P(24, 24)) + bezier(
        P(24, 24), P(28, 24), P(31.5, 17), P(39, 17)
    )[1:]
    draw.line(cur_a, fill=VIOLET, width=w, joint="curve")
    cur_b = bezier(P(39, 31), P(31.5, 31), P(28, 24), P(24, 24)) + bezier(
        P(24, 24), P(20, 24), P(16.5, 17), P(9, 17)
    )[1:]
    draw.line(cur_b, fill=(VIOLET[0], VIOLET[1], VIOLET[2], 158), width=w, joint="curve")

    # Central commitment point
    r = 3.2 * s
    cx, cy = P(24, 24)
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=PORCELAIN)
    r2 = 1.5 * s
    draw.ellipse([cx - r2, cy - r2, cy + r2, cy + r2] if False else [cx - r2, cy - r2, cx + r2, cy + r2], fill=VIOLET)


def render(size: int, pad_ratio: float = 0.0) -> Image.Image:
    img = Image.new("RGBA", (size, size), OBSIDIAN)
    # supersample for quality
    ss = 4 if size <= 64 else 2
    big = size * ss
    simg = Image.new("RGBA", (big, big), OBSIDIAN)
    sdraw = ImageDraw.Draw(simg)
    s = big / 48.0
    if pad_ratio:
        s = s * (1 - pad_ratio)
    off = (big - 48 * s) / 2.0
    draw_symbol(sdraw, s, off)
    img = simg.resize((size, size), Image.LANCZOS)
    return img


if __name__ == "__main__":
    out = "/home/z/my-project/rhestra/public"
    sizes = {"icon-16.png": 16, "icon-32.png": 32, "icon-48.png": 48,
             "icon-192.png": 192, "icon-512.png": 512,
             "apple-touch-icon.png": 180}
    ico_frames = []
    for name, px in sizes.items():
        pad = 0.08 if px <= 48 else (0.10 if px >= 180 else 0.0)
        img = render(px, pad)
        img.save(f"{out}/{name}")
        if px in (16, 32, 48):
            ico_frames.append(img)
    ico_frames[0].save(f"{out}/favicon.ico", format="ICO",
                       sizes=[(16, 16), (32, 32), (48, 48)], append_images=ico_frames[1:])
    print("favicons written")
