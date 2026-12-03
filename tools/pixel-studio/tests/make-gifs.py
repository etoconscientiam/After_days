# Тестовые GIF для автотестов: анимация с частичными кадрами, прозрачность + очистка + чересстрочность, один кадр.
# Эталонные кадры собирает Pillow. Запуск: python3 make-gifs.py <папка>
import sys, os
from PIL import Image, ImageDraw, ImageSequence
D = sys.argv[1]
def frames(n, w=96, h=64):
    out = []
    for i in range(n):
        im = Image.new('RGB', (w, h), (20, 30, 40))
        d = ImageDraw.Draw(im)
        d.rectangle([5 + i * 12, 10, 25 + i * 12, 30], fill=(230, 60 + i * 30, 40))
        d.ellipse([60, 30 + i * 3, 80, 50 + i * 3], fill=(40, 200, 120))
        out.append(im)
    return out
# 1) обычный, 6 кадров по 100 мс, оптимизированный (частичные кадры)
f = frames(6)
f[0].save(os.path.join(D, 'anim.gif'), save_all=True, append_images=f[1:], duration=100, loop=0, optimize=True)
# 2) прозрачность + disposal 2 (очистка) + чересстрочный, разные задержки
g = []
for i in range(4):
    im = Image.new('RGBA', (80, 60), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([i * 15, 10, i * 15 + 20, 40], fill=(255, 200, 0, 255))
    g.append(im)
g[0].save(os.path.join(D, 'trans.gif'), save_all=True, append_images=g[1:], duration=[50, 100, 150, 200], loop=0, disposal=2, interlace=True)
# 3) один кадр
frames(1)[0].save(os.path.join(D, 'still.gif'))
# эталоны: кадры, как их собирает Pillow
for name in ['anim.gif', 'trans.gif']:
    im = Image.open(os.path.join(D, name))
    for k, fr in enumerate(ImageSequence.Iterator(im)):
        fr.convert('RGBA').save(os.path.join(D, f'{name[:-4]}_ref{k}.png'))
    print(name, im.n_frames, [im.info.get('duration')])
