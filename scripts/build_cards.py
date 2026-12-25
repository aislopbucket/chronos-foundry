#!/usr/bin/env python3
"""
Chronos Foundry — Bespoke Feature Card Hero Banner Generator.
Renders 5 vibrant, flagship-tier 640x360 illustrated cards inside public/assets/
for the Stake-style Feature Modes modal:
  - card_base.jpg   (Standard Spin — Brass Observatory + Crown & Compass)
  - card_ante.jpg   (Overclocked Odds — Charged Amber + Triple Scatter Orrery)
  - card_forged.jpg (Forged Feature Spin — Electric Cyan + Catalyst + 2 Orbs)
  - card_ember.jpg  (Ember Free Spins — Blazing Inferno + Crown + Hourglass + 128× Heat)
  - card_solar.jpg  (Solar Super Spins — Radiant Solar Eclipse + Orrery + 500× Orb + Crown)
"""

import math
import os
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ROOT = "/home/antigravity/chronos-foundry"
ASSETS = os.path.join(ROOT, "public", "assets")
W, H = 640, 360


def load_sym(code: str, size: int) -> Image.Image:
    return Image.open(os.path.join(ASSETS, f"{code}.png")).convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)


def stamp_orb(orb_im: Image.Image, label: str, fill=(255, 246, 200, 255)) -> Image.Image:
    out = orb_im.copy()
    fp = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
    fs = int(out.width * (0.145 if len(label) >= 4 else 0.185))
    f = ImageFont.truetype(fp, fs) if os.path.exists(fp) else ImageFont.load_default()
    d = ImageDraw.Draw(out)
    bb = d.textbbox((0, 0), label, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    x = (out.width - tw) // 2 - bb[0]
    y = (out.height - th) // 2 - bb[1]
    d.text((x + 2, y + 3), label, font=f, fill=(20, 8, 2, 235))
    d.text((x, y), label, font=f, fill=fill, stroke_width=max(2, int(out.width * 0.015)), stroke_fill=(56, 20, 4, 255))
    return out


def tint_bg(img: Image.Image, rgb_tint, mix=0.35, sat=1.18, bright=1.02, contrast=1.12) -> Image.Image:
    im = ImageEnhance.Color(img).enhance(sat)
    im = ImageEnhance.Brightness(im).enhance(bright)
    im = ImageEnhance.Contrast(im).enhance(contrast)
    arr = np.asarray(im, dtype=np.float32)
    t = np.array(rgb_tint, dtype=np.float32)[None, None, :]
    blended = np.clip(arr * (1.0 - mix) + (arr * t / 255.0) * 1.45 * mix, 0, 255).astype(np.uint8)
    return Image.fromarray(blended, mode="RGB").convert("RGBA")


def radial_glow(canvas: Image.Image, cx, cy, rx, ry, rgb, alpha=160) -> Image.Image:
    yy, xx = np.mgrid[0:H, 0:W]
    d2 = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2
    g = np.exp(-d2 * 1.8) * (alpha / 255.0)
    layer = np.zeros((H, W, 4), dtype=np.uint8)
    layer[:, :, 0] = rgb[0]
    layer[:, :, 1] = rgb[1]
    layer[:, :, 2] = rgb[2]
    layer[:, :, 3] = np.clip(g * 255.0, 0, 255).astype(np.uint8)
    return Image.alpha_composite(canvas, Image.fromarray(layer, mode="RGBA"))


def add_sparks(canvas: Image.Image, color, count=42, seed=7) -> Image.Image:
    rng = np.random.default_rng(seed)
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    for _ in range(count):
        x = int(rng.uniform(10, W - 10))
        y = int(rng.uniform(10, H - 10))
        r = float(rng.uniform(1.5, 4.8))
        a = int(rng.uniform(120, 250))
        d.ellipse([x - r, y - r, x + r, y + r], fill=(*color, a))
    ov = ov.filter(ImageFilter.GaussianBlur(radius=1.0))
    return Image.alpha_composite(canvas, ov)


def paste_shadowed(canvas: Image.Image, sym: Image.Image, cx: int, cy: int, glow_col=None, glow_rad=18):
    x, y = cx - sym.width // 2, cy - sym.height // 2
    if glow_col:
        a = sym.split()[3].filter(ImageFilter.GaussianBlur(glow_rad))
        gl = Image.new("RGBA", sym.size, (*glow_col, 195))
        g_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        g_layer.paste(gl, (x, y), a)
        canvas = Image.alpha_composite(canvas, g_layer)
    # Soft dark grounded drop shadow
    sa = sym.split()[3].filter(ImageFilter.GaussianBlur(10))
    sh = Image.new("RGBA", sym.size, (8, 4, 2, 165))
    sh_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sh_layer.paste(sh, (x, y + 8), sa)
    canvas = Image.alpha_composite(canvas, sh_layer)
    canvas.paste(sym, (x, y), sym)
    return canvas


def vignette_bottom(canvas: Image.Image, bottom_alpha=215) -> Image.Image:
    vig = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    vd = ImageDraw.Draw(vig)
    for y in range(H):
        a = 0
        if y > H * 0.52:
            t = (y - H * 0.52) / (H * 0.48)
            a = int(bottom_alpha * (t ** 1.35))
        elif y < 48:
            a = int(95 * (1 - y / 48.0))
        if a > 0:
            vd.line([(0, y), (W, y)], fill=(12, 7, 4, a))
    return Image.alpha_composite(canvas, vig)


def draw_badge(canvas: Image.Image, cx: int, cy: int, text: str, bg, border, fg):
    fp = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    f = ImageFont.truetype(fp, 24) if os.path.exists(fp) else ImageFont.load_default()
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    bb = d.textbbox((0, 0), text, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    pad_x, pad_y = 14, 7
    d.rounded_rectangle([cx - tw // 2 - pad_x, cy - th // 2 - pad_y, cx + tw // 2 + pad_x, cy + th // 2 + pad_y],
                        radius=10, fill=bg, outline=border, width=3)
    d.text((cx - tw // 2 - bb[0], cy - th // 2 - bb[1]), text, font=f, fill=fg)
    return Image.alpha_composite(canvas, ov)


def main():
    bg_base = Image.open(os.path.join(ASSETS, "bg_base.jpg")).convert("RGB").resize((W, H), Image.Resampling.LANCZOS)
    bg_bonus = Image.open(os.path.join(ASSETS, "bg_bonus.jpg")).convert("RGB").resize((W, H), Image.Resampling.LANCZOS)

    # 1. card_base.jpg — Classic Observatory Crown & Compass
    c = tint_bg(bg_base, (220, 178, 102), mix=0.22, sat=1.18, bright=1.08)
    c = radial_glow(c, W // 2, 165, 210, 130, (245, 190, 82), 145)
    c = paste_shadowed(c, load_sym("H3", 170), 175, 185, (72, 148, 255), 14)
    c = paste_shadowed(c, load_sym("H4", 170), 465, 185, (48, 224, 152), 14)
    c = paste_shadowed(c, load_sym("H1", 230), 320, 170, (255, 200, 84), 22)
    c = add_sparks(c, (255, 224, 138), 26, seed=1)
    c = vignette_bottom(c)
    c.convert("RGB").save(os.path.join(ASSETS, "card_base.jpg"), quality=90)

    # 2. card_ante.jpg — Overclocked Odds (Triple Astral Orrery + molten gold surge!)
    c = tint_bg(bg_base, (255, 142, 42), mix=0.38, sat=1.35, bright=1.12, contrast=1.2)
    c = radial_glow(c, W // 2, 165, 250, 145, (255, 150, 38), 185)
    c = paste_shadowed(c, load_sym("S", 160), 160, 190, (255, 180, 56), 18)
    c = paste_shadowed(c, load_sym("S", 160), 480, 190, (255, 180, 56), 18)
    c = paste_shadowed(c, load_sym("S", 235), 320, 160, (255, 225, 112), 26)
    c = add_sparks(c, (255, 192, 74), 48, seed=2)
    c = vignette_bottom(c)
    c = draw_badge(c, 540, 54, "3× ODDS", (68, 26, 6, 230), (255, 192, 72, 255), (255, 238, 178, 255))
    c.convert("RGB").save(os.path.join(ASSETS, "card_ante.jpg"), quality=90)

    # 3. card_forged.jpg — Forged Feature Spin (Electric Cyan Aether Catalyst + 2 Orbs!)
    c = tint_bg(bg_base, (34, 212, 204), mix=0.42, sat=1.28, bright=1.08, contrast=1.22)
    c = radial_glow(c, W // 2, 165, 240, 145, (42, 245, 232), 185)
    # Draw electric diagonal lightning arcs across banner
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)
    for pts in [
        [(60, 220), (145, 140), (210, 175), (320, 155)],
        [(580, 210), (495, 130), (425, 170), (320, 155)],
    ]:
        od.line(pts, fill=(92, 255, 246, 220), width=6)
        od.line(pts, fill=(230, 255, 255, 245), width=2)
    ov = ov.filter(ImageFilter.GaussianBlur(0.8))
    c = Image.alpha_composite(c, ov)
    c = paste_shadowed(c, stamp_orb(load_sym("M", 165), "50×"), 150, 185, (255, 178, 66), 18)
    c = paste_shadowed(c, stamp_orb(load_sym("M", 165), "100×", (255, 252, 228, 255)), 490, 185, (255, 210, 96), 18)
    c = paste_shadowed(c, load_sym("C", 230), 320, 165, (56, 255, 245), 28)
    c = add_sparks(c, (120, 255, 248), 46, seed=3)
    c = vignette_bottom(c)
    c = draw_badge(c, 535, 54, "PRE-HEAT", (8, 42, 46, 235), (72, 255, 242, 255), (215, 255, 252, 255))
    c.convert("RGB").save(os.path.join(ASSETS, "card_forged.jpg"), quality=90)

    # 4. card_ember.jpg — Ember Free Spins (Molten Inferno + Hourglass + Crown + 128× badge!)
    c = tint_bg(bg_bonus, (255, 110, 36), mix=0.30, sat=1.32, bright=1.08, contrast=1.18)
    c = radial_glow(c, W // 2, 165, 255, 155, (255, 116, 28), 195)
    c = paste_shadowed(c, load_sym("H2", 185), 160, 180, (255, 152, 42), 18)
    c = paste_shadowed(c, load_sym("S", 180), 485, 175, (255, 200, 72), 20)
    c = paste_shadowed(c, load_sym("H1", 235), 320, 165, (255, 92, 42), 26)
    c = add_sparks(c, (255, 148, 56), 56, seed=4)
    c = vignette_bottom(c)
    c = draw_badge(c, 520, 54, "10–12 SPINS", (78, 20, 6, 235), (255, 148, 62, 255), (255, 232, 186, 255))
    c.convert("RGB").save(os.path.join(ASSETS, "card_ember.jpg"), quality=90)

    # 5. card_solar.jpg — Solar Eclipse Super Spins (Blazing Gold Supernova + 500× + Orrery + Crown!)
    c = tint_bg(bg_bonus, (255, 214, 78), mix=0.36, sat=1.42, bright=1.22, contrast=1.24)
    c = radial_glow(c, W // 2, 150, 290, 175, (255, 232, 118), 220)
    # Solar god-rays bursting behind hero cluster
    rays = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rays)
    for k in range(16):
        a = k * (2 * math.pi / 16)
        a1, a2 = a - 0.08, a + 0.08
        rd.polygon([(320, 155), (320 + math.cos(a1) * 420, 155 + math.sin(a1) * 420),
                    (320 + math.cos(a2) * 420, 155 + math.sin(a2) * 420)], fill=(255, 235, 150, 48))
    rays = rays.filter(ImageFilter.GaussianBlur(3.0))
    c = Image.alpha_composite(c, rays)
    c = paste_shadowed(c, stamp_orb(load_sym("M", 175), "500×", (255, 255, 255, 255)), 145, 180, (255, 232, 112), 24)
    c = paste_shadowed(c, load_sym("S", 190), 495, 175, (255, 224, 96), 24)
    c = paste_shadowed(c, load_sym("H1", 240), 320, 162, (255, 235, 128), 30)
    c = add_sparks(c, (255, 244, 178), 64, seed=5)
    c = vignette_bottom(c)
    c = draw_badge(c, 520, 54, "15 SUPER", (94, 52, 6, 238), (255, 232, 122, 255), (255, 252, 226, 255))
    c.convert("RGB").save(os.path.join(ASSETS, "card_solar.jpg"), quality=92)

    print("Generated all 5 bespoke Feature Card hero banners!")


if __name__ == "__main__":
    main()
