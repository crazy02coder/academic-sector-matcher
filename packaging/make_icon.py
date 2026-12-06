"""Uygulama logosundan (üst çubuktaki .brand-mark: mavi-mor kare, iki halka) simgeleri üretir.

    .venv\\Scripts\\python packaging\\make_icon.py

  asm.ico, asm-128.png             uygulamanın simgesi
  wizard-small.bmp, wizard-large.bmp   kurulum sihirbazının görselleri
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent
A, B = (0x24, 0x46, 0xD8), (0x7A, 0x5C, 0xFF)  # style.css: --brand → #7a5cff (135°)


def mark(size: int) -> Image.Image:
    s = 4  # kenar yumuşatma için büyük çizilip küçültülür
    n = size * s
    grad = Image.new("RGB", (n, n))
    px = grad.load()
    for y in range(n):
        for x in range(n):
            t = (x + y) / (2 * n - 2)
            px[x, y] = tuple(round(a + (b - a) * t) for a, b in zip(A, B))
    mask = Image.new("L", (n, n), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, n - 1, n - 1), radius=round(n * 10 / 34), fill=255)
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img)
    r, w, cy = n * 6 / 34, max(1, round(n * 2.5 / 34)), n * 17 / 34
    left, right = n * 12 / 34, n * 22 / 34
    d.ellipse((left - r, cy - r, left + r, cy + r), outline="white", width=w)
    d.ellipse((right - r, cy - r, right + r, cy + r), fill="white", outline="white", width=w)
    return img.resize((size, size), Image.LANCZOS)


def wizard(w: int, h: int, logo: int) -> Image.Image:
    img = Image.new("RGB", (w, h), "white")
    m = mark(logo)
    img.paste(m, ((w - logo) // 2, (h - logo) // 2), m)
    return img


if __name__ == "__main__":
    big = mark(256)
    big.save(OUT / "asm.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    mark(128).save(OUT / "asm-128.png")
    wizard(164, 314, 112).save(OUT / "wizard-large.bmp")
    wizard(55, 58, 44).save(OUT / "wizard-small.bmp")
    print("ok")
