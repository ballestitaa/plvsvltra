# Genera las imágenes del instalador NSIS (cabecera y lateral) con el estilo de la app. Requiere Pillow.
# Uso: python scripts/make-installer-art.py
import math, random
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parent.parent
out = root / "src-tauri" / "installer"
out.mkdir(exist_ok=True)
BG, FG, MUTED = (9, 9, 11), (244, 244, 245), (113, 113, 122)
CLAUDE, GEMINI = (217, 119, 87), (78, 160, 255)
bold = lambda s: ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", s)
mono = lambda s: ImageFont.truetype("C:/Windows/Fonts/consola.ttf", s)
logo = Image.open(root / "src-tauri" / "icons" / "icon.png").convert("RGBA")

def halftone(img, cx, cy, radius, step=6):
    """Puntos que se desvanecen desde un centro: el fondo punteado de la app."""
    d = ImageDraw.Draw(img)
    for y in range(0, img.height, step):
        for x in range(0, img.width, step):
            t = 1 - math.hypot(x - cx, y - cy) / radius
            if t > 0:
                r = 0.3 + 1.5 * t
                c = tuple(int(BG[i] + (70 - BG[i]) * t) for i in range(3))
                d.ellipse((x - r, y - r, x + r, y + r), fill=c)

def paste_logo(img, size, xy):
    l = logo.resize((size, size), Image.LANCZOS)
    img.paste(l, xy, l)

# Lateral 164x314 (pantallas de bienvenida y fin)
s = Image.new("RGB", (164, 314), BG)
halftone(s, 82, 120, 150)
paste_logo(s, 64, (50, 70))
d = ImageDraw.Draw(s)
d.text((82, 160), "PlvsVltra", font=bold(21), fill=FG, anchor="mm")
d.text((82, 184), "Claude + Gemini", font=mono(11), fill=MUTED, anchor="mm")
d.text((82, 198), "memoria compartida", font=mono(11), fill=MUTED, anchor="mm")
d.ellipse((66, 296, 72, 302), fill=CLAUDE); d.ellipse((78, 296, 84, 302), fill=GEMINI)
d.text((92, 299), "ballestitaa", font=mono(10), fill=MUTED, anchor="lm")
s.save(out / "sidebar.bmp")

# Cabecera 150x57
h = Image.new("RGB", (150, 57), BG)
halftone(h, 120, 28, 70, 5)
paste_logo(h, 34, (12, 11))
d = ImageDraw.Draw(h)
d.text((54, 22), "PlvsVltra", font=bold(15), fill=FG, anchor="lm")
d.text((54, 38), "by ballestitaa", font=mono(9), fill=MUTED, anchor="lm")
h.save(out / "header.bmp")
print("ok")
