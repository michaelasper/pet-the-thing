"""Paint the Dainty nail sheet. Run: uv run --with pillow python scripts/manicures.py"""

import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'public/assets'
SHEET = 'hand-feminine-manicures.webp'
X, Y, W, H = 128, 36, 232, 168
CROP = (X, Y, X + W, Y + H)

# Thumb to pinky: center, length, width, tilt from +Y toward +X in degrees.
POSES = {
    'open': [(158, 180, 36, 14, 7), (216, 72, 28, 13, 11), (254, 57, 30, 15, 9),
             (293, 81, 30, 14, 14), (349, 134, 25, 10, 2)],
    'grip': [(140, 150, 38, 14, 9), (206, 58, 17, 11, 36), (243, 49, 18, 11, 41),
             (289, 69, 23, 11, 46), (347, 111, 19, 4, 18)],
}
BLUSH = '#fcb6b1'
WHITE = '#fffdfa'
BUTTER = '#ffe56c'
AMBER = '#d37d10'
COCOA = '#54221b'


def flower(nail, x, y, radius, center):
    petal = Image.new('L', nail.size)
    w = round(radius / 4)
    ImageDraw.Draw(petal).ellipse((x - w, y - radius, x + w, y), 255)
    for angle in range(12, 360, 60):
        nail.paste(WHITE, (0, 0, *nail.size), petal.rotate(angle, center=(x, y)))
    ImageDraw.Draw(nail).circle((x, y), radius * 0.31, center)


def peeking_face(d, grip):
    for x, tip in [(23, 12), (61, 60 if grip else 81)]:
        d.polygon([(x - 15, 70), (x + 15, 70), (tip + 12, 137), (tip, 171),
                   (tip - 12, 137)], BUTTER, AMBER, 3)
        d.polygon([(tip - 12, 135), (tip + 12, 135), (tip, 173)], COCOA)
    d.ellipse((-21, -42, 112, 102), BUTTER, AMBER, 3)
    for x in (26, 69) if grip else (29, 65):
        d.circle((x, 63), 14 if grip else 11, '#391719')
        d.circle((x - 3, 66), 4, WHITE)
    d.polygon([(39, 44), (55, 44), (47, 33)], COCOA)


def lightning_tail(d, grip):
    d.ellipse((-23, -70, 123, 74), BUTTER, AMBER, 3)
    for y in [37] if grip else [23, 41]:
        d.rounded_rectangle((32, y, 71, y + 10), 5, '#a44a1b')
    if grip:
        bolt = [(38, 69), (66, 86), (36, 104), (72, 116), (44, 177), (0, 159), (21, 128), (0, 102)]
    else:
        bolt = [(39, 73), (68, 85), (42, 105), (85, 124), (56, 179), (8, 151), (31, 126), (1, 108)]
    d.polygon(bolt, BUTTER, AMBER, 4)
    d.polygon([(37, 59), (51, 59), (66, 87), (28, 81)], '#9b401a')


def paw(d, _grip):
    for x, y in [(12, 82), (33, 56), (63, 56), (82, 82)]:
        d.ellipse((x - 11, y - 15, x + 11, y + 15), COCOA)
    d.polygon([(19, 124), (33, 94), (57, 94), (72, 124)], COCOA)
    for x, y in [(45, 108), (34, 128), (56, 128)]:
        d.circle((x, y), 18, COCOA)


def chevron(d, _grip):
    for y, ink in [(146, '#ad582d'), (116, '#fff0c5'), (65, '#a14e2e')]:
        d.polygon([(-5, -1), (105, -1), (105, y - 56), (46, y), (-5, y - 50)], ink)


def leaf(d, _grip):
    d.polygon([(76, 30), (81, 82), (67, 122), (43, 142), (16, 145), (6, 111),
               (15, 78), (38, 59)], '#08735e')
    d.polygon([(76, 30), (16, 145), (6, 111), (15, 78), (38, 59)], '#30b784')
    d.line([(12, 157), (60, 69)], '#deff91', 8)
    d.line([(26, 85), (32, 119), (60, 112)], '#deff91', 6)


def bud(d, _grip):
    d.line([(45, 83), (50, 175)], '#08735e', 10)
    d.polygon([(49, 160), (17, 140), (6, 104), (38, 118)], '#108368')
    d.polygon([(47, 144), (57, 111), (91, 96), (77, 126)], '#29b173')
    d.polygon([(15, 40), (36, 54), (50, 22), (63, 52), (83, 39), (74, 82),
               (53, 99), (31, 93), (17, 70)], '#da3268')
    d.polygon([(15, 40), (56, 70), (53, 99), (31, 93), (17, 70)], '#ff81a1')


def flame(d, _grip):
    d.polygon([(30, 141), (11, 123), (8, 96), (25, 68), (30, 92), (48, 61),
               (43, 21), (68, 55), (78, 103), (91, 86), (82, 122), (62, 146)], '#e94c12')
    d.polygon([(25, 114), (45, 88), (52, 59), (69, 110), (62, 146), (30, 141)], '#ff951f')
    d.polygon([(27, 132), (48, 89), (60, 130), (50, 148)], '#fff074')


def ember(d, _grip):
    d.ellipse((-24, -50, 124, 74), '#fb6324')
    d.polygon([(49, 46), (61, 93), (88, 104), (59, 119), (42, 168), (30, 119),
               (2, 102), (32, 90)], '#ffdc32', '#d06b0a', 6)
    d.circle((45, 103), 10, WHITE)


def wave(d, _grip):
    d.ellipse((-25, 42, 81, 163), '#087eac')
    d.ellipse((28, 68, 100, 151), '#65e4ef')
    d.arc((-27, 49, 74, 144), 186, 373, WHITE, 18)
    d.arc((31, 74, 74, 116), -10, 220, WHITE, 16)
    d.line([(0, 120), (40, 147), (100, 156)], WHITE, 10)


def shell(d, _grip):
    d.polygon([(47, 44), (84, 70), (84, 115), (46, 142), (8, 119), (8, 69)],
              '#b25c20', '#fff6c8', 8)
    d.polygon([(45, 66), (68, 82), (68, 107), (45, 120), (22, 106), (22, 82)], '#ffbd63')


def note(d, _grip):
    teal = '#055766'
    d.ellipse((6, 110, 55, 150), teal)
    d.line([(46, 131), (46, 42)], teal, 17)
    d.polygon([(38, 38), (83, 56), (83, 89), (39, 68)], teal)


def star(d, _grip):
    d.polygon([(47, 32), (61, 75), (100, 76), (69, 106), (77, 151), (44, 128),
               (10, 148), (20, 105), (-6, 74), (31, 73)], '#ff87b0', '#bd2866', 7)
    d.circle((42, 93), 9, WHITE)


# Solid gel, flower center, middle and ring designs on their own base coats.
SETS = {
    'pikachu':    (BUTTER, '#f99314', (peeking_face, BLUSH), (lightning_tail, BLUSH)),
    'eevee':      ('#ca8050', '#894329', (paw, '#ffdeb0'), (chevron, BLUSH)),
    'bulbasaur':  ('#59d3a9', '#e84778', (leaf, '#b0efbe'), (bud, BLUSH)),
    'charmander': ('#ff883c', '#f8550e', (flame, '#ffdbc4'), (ember, BLUSH)),
    'squirtle':   ('#49ccf1', '#138dbd', (wave, '#4fcbef'), (shell, '#57d6e2')),
    'jigglypuff': ('#ff8eb8', '#0c8590', (note, '#ffacc8'), (star, '#ffebee')),
}


def paint(design, grip):
    """Work on 100×200 nails with the free edge at the top and the cuticle at the bottom."""
    solid, center, middle, ring = design
    thumb = Image.new('RGB', (100, 200), solid)
    pinky = thumb.copy()
    index = Image.new('RGB', thumb.size, BLUSH)
    flower(thumb, 54, 81, 39, center)
    flower(index, 46, 80, 44, center)
    if not grip:
        flower(index, 67, 142, 22, center)
        ImageDraw.Draw(index).circle((23, 138), 7, WHITE)
    nails = [(thumb, solid), (index, BLUSH)]
    for motif, base in [middle, ring]:
        nail = Image.new('RGB', thumb.size, base)
        motif(ImageDraw.Draw(nail), grip)
        nails.append((nail, base))
    nails.append((pinky, solid))
    for nail, _ in nails:
        d = ImageDraw.Draw(nail, 'RGBA')
        d.arc((9, 124, 91, 183), 43, 130, (255, 255, 255, 184), 6)
        d.circle((28, 162), 4, (255, 255, 255, 199))
    ImageDraw.Draw(thumb, 'RGBA').ellipse((23, 114, 31, 151), (255, 255, 255, 207))
    ImageDraw.Draw(pinky).ellipse((19, 48, 30, 130), WHITE)
    return nails


def decal(pose, design, mask, hand):
    scale = 8
    tile = Image.new('RGB', (W * scale, H * scale), BLUSH)
    nails = paint(design, pose == 'grip')
    for (nail, base), (x, y, length, width, tilt) in zip(nails, POSES[pose], strict=True):
        gel = nail.resize((width * scale, length * scale), Image.Resampling.LANCZOS)
        cx, cy = (x - X) * scale, (y - Y) * scale
        tile.paste(base, (cx - gel.width, cy - gel.height, cx + gel.width, cy + gel.height))
        gel = gel.rotate(tilt, Image.Resampling.BICUBIC, expand=True, fillcolor=base)
        tile.paste(gel, (cx - gel.width // 2, cy - gel.height // 2))
    tile = tile.resize((W, H), Image.Resampling.LANCZOS)
    shade = hand.convert('L').point(lambda luma: 255 * (luma / 240) ** 1.3).convert('RGB')
    gloss = mask.getchannel('B').point(lambda b: 72 * (b / 255) ** 6)
    gloss = ImageChops.multiply(gloss, tile.convert('L')).convert('RGB')
    tile = ImageChops.screen(ImageChops.multiply(tile, shade), gloss)
    tile.putalpha(ImageChops.add(mask.getchannel('R'), mask.getchannel('G')))
    return tile


def generate():
    tiles = {}
    sheet = Image.new('RGBA', (W * len(POSES), H * len(SETS)))
    rows = {name: i for i, name in enumerate(SETS)}
    for col, pose in enumerate(POSES):
        hand = Image.open(ASSETS / f'hand-feminine-{pose}.webp').crop(CROP)
        mask = Image.open(ASSETS / f'hand-feminine-{pose}-nails.webp').crop(CROP)
        for name, design in SETS.items():
            tiles[name, pose] = decal(pose, design, mask, hand)
            sheet.paste(tiles[name, pose], (col * W, rows[name] * H))
    sheet.save(ASSETS / SHEET, lossless=True, method=6)
    manifest = dict(asset=f'./assets/{SHEET}', x=X, y=Y, width=W, height=H, rows=rows)
    (ROOT / 'src/pokemon/manicures.json').write_text(json.dumps(manifest, indent=2) + '\n')
    return tiles


if __name__ == '__main__':
    generate()
