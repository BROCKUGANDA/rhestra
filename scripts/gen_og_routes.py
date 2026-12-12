"""Per-route Open Graph cards (1200x630) for RHESTRA.

Follows scripts/gen_og.py (same design system: obsidian ground, aurora
wash, instrument grid, violet symbol) but parametrized per route and
portable to Windows fonts. Output cards carry no protocol figures -
only route titles and the protocol's standing disclosures, so they
cannot go stale or misstate live state. Text is measured and shrunk
to fit the text column, so no line can clip at the card edge.

Run:  python scripts/gen_og_routes.py
Writes rhestra/public/og-{overview,exchange,protocol}.png
"""
import os

from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
OBSIDIAN = (8, 11, 19)
VIOLET = (155, 135, 255)
ION = (109, 227, 255)
MIST = (153, 163, 181)
PORCELAIN = (232, 234, 242)
AMBER = (255, 184, 107)

FONT_CANDIDATES_BOLD = [
    "C:/Windows/Fonts/segoeuib.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
FONT_CANDIDATES = [
    "C:/Windows/Fonts/segoeui.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def font(candidates, size):
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


ROUTES = {
    "og-overview.png": {
        "kicker": "RHESTRA CONSOLE",
        "title": "Protocol Overview",
        "lines": ["Commitment flow, liquidity reserves", "and settlement activity."],
    },
    "og-exchange.png": {
        "kicker": "RHESTRA EXCHANGE",
        "title": "Fund commitments",
        "title2": "under explicit terms",
        "lines": ["Discover, compare and fund time-bound", "commitments. Inspect collateral first."],
    },
    "og-protocol.png": {
        "kicker": "RHESTRA PROTOCOL",
        "title": "How it works -",
        "title2": "and its limits",
        "lines": ["Funding, settlement waterfalls, risks", "and audit status, answered directly."],
    },
}


def fit(draw, text, candidates, max_size, max_width):
    size = max_size
    while size > 18:
        f = font(candidates, size)
        if draw.textlength(text, font=f) <= max_width:
            return f
        size -= 2
    return font(candidates, size)


def make_card(spec):
    img = Image.new("RGB", (W, H), OBSIDIAN)
    draw = ImageDraw.Draw(img, "RGBA")
    # Subtle aurora wash (few, faint passes - no solid blob).
    for i in range(60):
        t = i / 60
        x = int(W * 0.95 - t * 200)
        y = int(-120 + t * 120)
        r = 260 - t * 120
        draw.ellipse([x - r, y - r, x + r, y + r], fill=(155, 135, 255, 2))
    # Instrument grid.
    for gx in range(0, W, 44):
        draw.line([gx, 0, gx, H], fill=(153, 163, 181, 10), width=1)
    for gy in range(0, H, 44):
        draw.line([0, gy, W, gy], fill=(153, 163, 181, 10), width=1)

    # RHESTRA symbol (same geometry as gen_og.py), left.
    cx, cy, s = 205, 315, 8.6

    def P(x, y):
        return (cx + (x - 24) * s, cy + (y - 24) * s)

    hex_pts = [P(24, 4.6), P(41, 14.4), P(41, 33.6), P(24, 43.4), P(7, 33.6), P(7, 14.4)]
    draw.polygon(hex_pts, outline=(153, 163, 181, 150), width=4)
    draw.polygon([P(24, 10.5), P(30.6, 26), P(17.4, 26)], fill=(155, 135, 255, 66))
    draw.polygon([P(14.5, 32), P(21.5, 32), P(18, 37.8)], fill=(109, 227, 255, 62))
    draw.polygon([P(33.5, 32), P(26.5, 32), P(30, 37.8)], fill=(143, 240, 208, 62))

    def bezier(p0, p1, p2, p3, n=64):
        pts = []
        for i in range(n + 1):
            t = i / n
            mt = 1 - t
            x = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
            y = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
            pts.append(P(x, y))
        return pts

    cur_a = bezier(P(9, 31), P(16.5, 31), P(20, 24), P(24, 24)) + bezier(P(24, 24), P(28, 24), P(31.5, 17), P(39, 17))[1:]
    draw.line(cur_a, fill=VIOLET, width=6, joint="curve")
    cur_b = bezier(P(39, 31), P(31.5, 31), P(28, 24), P(24, 24)) + bezier(P(24, 24), P(20, 24), P(16.5, 17), P(9, 17))[1:]
    draw.line(cur_b, fill=(155, 135, 255, 150), width=6, joint="curve")
    r = 3.2 * s
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=PORCELAIN)
    r2 = 1.5 * s
    draw.ellipse([cx - r2, cy - r2, cx + r2, cy + r2], fill=VIOLET)

    f_kicker = font(FONT_CANDIDATES_BOLD, 24)
    f_small = font(FONT_CANDIDATES, 24)
    f_micro = font(FONT_CANDIDATES_BOLD, 22)

    x = 430
    max_w = 1080 - x
    draw.text((x, 150), spec["kicker"], font=f_kicker, fill=ION)
    y = 196
    draw.text((x, y), spec["title"], font=fit(draw, spec["title"], FONT_CANDIDATES_BOLD, 64, max_w), fill=PORCELAIN)
    if spec.get("title2"):
        y += 76
        draw.text((x, y), spec["title2"], font=fit(draw, spec["title2"], FONT_CANDIDATES_BOLD, 64, max_w), fill=PORCELAIN)
    y += 92
    for line in spec["lines"]:
        draw.text((x, y), line, font=fit(draw, line, FONT_CANDIDATES, 34, max_w), fill=MIST)
        y += 46

    # Gradient accent bar (aurora reserve).
    for gx in range(x, 1080):
        t = (gx - x) / max(1080 - x, 1)
        c = tuple(int(VIOLET[i] + (ION[i] - VIOLET[i]) * t) for i in range(3))
        draw.line([gx, y + 14, gx, y + 22], fill=c)

    draw.text((56, 560), "RHESTRA PROTOCOL", font=f_micro, fill=(153, 163, 181, 200))
    draw.text((56, 590), "preprod - simulated - not audited", font=f_micro, fill=AMBER)
    draw.text((x, 560), "rhestra.aiazimara.com", font=f_small, fill=MIST)
    return img


def main():
    out_dir = os.path.join(os.path.dirname(__file__), "..", "rhestra", "public")
    for name, spec in ROUTES.items():
        path = os.path.normpath(os.path.join(out_dir, name))
        make_card(spec).save(path, optimize=True)
        print(f"{name} written -> {path}")


if __name__ == "__main__":
    main()
