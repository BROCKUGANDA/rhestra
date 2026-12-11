"""Branded Open Graph image (1200x630) matching the RHESTRA design system."""
from PIL import Image, ImageDraw, ImageFont
import math

W, H = 1200, 630
OBSIDIAN = (8, 11, 19, 255)
VIOLET = (155, 135, 255)
ION = (109, 227, 255)
GLACIER = (143, 240, 208)
MIST = (153, 163, 181)
PORCELAIN = (232, 234, 242)

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

img = Image.new("RGB", (W, H), OBSIDIAN[:3])
draw = ImageDraw.Draw(img, "RGBA")

# Layered aurora washes (Deep Current atmosphere)
for i in range(220):
    t = i / 220
    x = int(W * 0.95 - t * 200)
    y = int(-120 + t * 120)
    r = 260 - t * 120
    draw.ellipse([x - r, y - r, x + r, y + r], fill=(155, 135, 255, 5))

# Instrument grid
for gx in range(0, W, 44):
    draw.line([gx, 0, gx, H], fill=(153, 163, 181, 10), width=1)
for gy in range(0, H, 44):
    draw.line([0, gy, W, gy], fill=(153, 163, 181, 10), width=1)

# Draw the RHESTRA symbol (large, left side)
cx, cy, s = 205, 268, 8.6
o = 0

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

# Wordmark + tagline
f_word = ImageFont.truetype(FONT_BOLD, 92)
f_tag = ImageFont.truetype(FONT, 40)
f_small = ImageFont.truetype(FONT, 24)
f_micro = ImageFont.truetype(FONT_BOLD, 22)

draw.text((430, 190), "RHESTRA", font=f_word, fill=PORCELAIN[:3])
draw.text((434, 296), "Commitment-native finance", font=f_tag, fill=MIST[:3])
draw.text((434, 348), "on Cardano", font=f_tag, fill=MIST[:3])

# Gradient accent bar (aurora reserve)
for x in range(430, 1080):
    t = (x - 430) / 650
    c = tuple(int(VIOLET[i] + (ION[i] - VIOLET[i]) * t) for i in range(3))
    draw.line([x, 440, x, 448], fill=c)

draw.text((434, 472), "Deterministic settlement waterfalls. Validator-enforced transitions.", font=f_small, fill=MIST[:3])
draw.text((434, 508), "Explicit terms. Auditable history. No guaranteed yields - ever.", font=f_small, fill=MIST[:3])

draw.text((56, 560), "RHESTRA PROTOCOL", font=f_micro, fill=(153, 163, 181, 200))
draw.text((56, 590), "preprod - simulated - not audited", font=f_micro, fill=(255, 184, 107, 220))

img.save("/home/z/my-project/rhestra/public/og.png", optimize=True)
print("og.png written")
