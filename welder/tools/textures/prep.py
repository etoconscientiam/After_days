"""
Prepare the workshop's photo textures for the game's low-res look.

    python3 tools/textures/prep.py <folder with the 2048 px sources>

Each source (seamless, 2048 px; WHOLE ones are single pictures) is box-filtered down to 128 px (an exact 16x16 average, so the tiling
survives), its contrast lifted a little, and cut to a small palette without dithering. Textures used on
small things also get a 64 px version. leather and burlap show a seam where they tile: they are shifted
by half and their edges blended into the middle first. Writes assets/textures/<name>.png (and _64.png).
"""
import sys, os
from PIL import Image, ImageEnhance, ImageChops

NAMES = ['floor_planks', 'bench_top', 'wall_brick', 'wall_plaster', 'stone_blocks', 'steel_plate', 'iron_rust',
         'leather', 'burlap', 'copper_a', 'copper_b', 'timber_beam', 'pegboard',
         'bench_plate', 'tape_wrap', 'rubber_grip', 'forged_steel', 'glove_suede']
SMALL = {'iron_rust', 'leather', 'burlap', 'copper_a', 'copper_b', 'steel_plate',
         'tape_wrap', 'rubber_grip', 'forged_steel', 'glove_suede'}
# Not tiles but whole pictures, at their own size: the welding table's top (80 x 54 cm, 3:2) gets about the
# texel density of the room's 30 cm tiles.
WHOLE = {'bench_plate': (300, 200)}
# Contrast per texture where the default is too loud: the plate is the backdrop of every job, so its chalk and
# old beads must stay quieter than the part on it.
CONTRASTS = {'bench_plate': 0.7}
UNSEAM = {'leather', 'burlap'}
COLORS = 28
CONTRAST = 1.18
# The finer set for the PS2-like look (SKIN.look.texHi): twice the texels, a fuller palette. Written as
# <name>_256.png next to the 128 px ones, for the tiles the room and the parts use at full size.
HI = 256
HI_COLORS = 96
HI_NAMES = {'floor_planks', 'bench_top', 'wall_brick', 'wall_plaster', 'stone_blocks', 'steel_plate', 'iron_rust',
            'timber_beam', 'pegboard'}


def unseam(im: Image.Image) -> Image.Image:
    """Hide the seam: roll by half (the seam goes to the middle, the old middle to the edges, where it
    joins itself) and fade back to the original toward the middle, along both axes."""
    w, h = im.size
    for axis in (1, 0):
        rolled = ImageChops.offset(im, 0, h // 2) if axis else ImageChops.offset(im, w // 2, 0)
        n = h if axis else w
        # Weight of the rolled copy: 1 at the edges, 0 in the middle (smooth).
        ramp = Image.new('L', (1, n) if axis else (n, 1))
        for i in range(n):
            d = abs(i - n / 2) / (n / 2)
            v = int(255 * min(1.0, max(0.0, (d - 0.15) / 0.55)) ** 1.5)
            ramp.putpixel((0, i) if axis else (i, 0), v)
        mask = ramp.resize((w, h))
        im = Image.composite(rolled, im, mask)
    return im


def prep(src: Image.Image, size, contrast: float = CONTRAST, colors: int = COLORS) -> Image.Image:
    im = src.resize(size if isinstance(size, tuple) else (size, size), Image.Resampling.BOX)
    im = ImageEnhance.Contrast(im).enhance(contrast)
    return im.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert('RGB')


def main() -> None:
    src_dir = sys.argv[1]
    out_dir = os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'textures')
    os.makedirs(out_dir, exist_ok=True)
    for n in NAMES:
        p = next((os.path.join(src_dir, n + e) for e in ('.png', '.jpg', '.jpeg') if os.path.exists(os.path.join(src_dir, n + e))), None)
        if not p:
            print('missing', n)
            continue
        im = Image.open(p).convert('RGB')
        if n in UNSEAM:
            im = unseam(im)
        prep(im, WHOLE.get(n, 128), CONTRASTS.get(n, CONTRAST)).save(os.path.join(out_dir, n + '.png'), optimize=True)
        if n in SMALL:
            prep(im, 64).save(os.path.join(out_dir, n + '_64.png'), optimize=True)
        if n in HI_NAMES:
            prep(im, HI, CONTRASTS.get(n, CONTRAST), HI_COLORS).save(os.path.join(out_dir, n + '_256.png'), optimize=True)
        print(n)


if __name__ == '__main__':
    main()
