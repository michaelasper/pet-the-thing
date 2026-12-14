"""Check the shipped artwork with uv run --with pillow python tests/test_manicures.py."""

import json
from pathlib import Path
import unittest

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]


class ManicureSheetTest(unittest.TestCase):
    def test_each_decal_covers_exactly_the_original_nails(self):
        layout = json.loads((ROOT / 'src/pokemon/manicures.json').read_text())
        sheet = Image.open(ROOT / 'public' / layout['asset'])
        w, h = layout['width'], layout['height']
        self.assertEqual(sheet.size, (w * 2, h * len(layout['rows'])))
        for col, pose in enumerate(['open', 'grip']):
            mask = Image.open(ROOT / f'public/assets/hand-feminine-{pose}-nails.webp')
            coverage = ImageChops.add(mask.getchannel('R'), mask.getchannel('G'))
            for name, row in layout['rows'].items():
                with self.subTest(pose=pose, companion=name):
                    tile = sheet.crop((col * w, row * h, (col + 1) * w, (row + 1) * h))
                    alpha = Image.new('L', mask.size)
                    alpha.paste(tile.getchannel('A'), (layout['x'], layout['y']))
                    self.assertIsNone(ImageChops.difference(alpha, coverage).getbbox())


if __name__ == '__main__':
    unittest.main()
