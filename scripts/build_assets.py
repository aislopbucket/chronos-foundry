#!/usr/bin/env python3
"""
Chronos Foundry — Asset Pipeline
1. Optimizes AI-generated backgrounds (bg_base, bg_bonus).
2. Extracts clean transparent sprites for H1-H4 via border BFS flood-fill alpha matting.
3. Renders high-res supersampled (768 -> 384) PBR metallic/gemstone sprites for L1-L5, S, M, C
   matching the exact brushed-brass & faceted-crystal art direction of H1-H4.
4. Builds a sprite preview sheet and Stake Engine Studio media assets (3:4 tile, 16:9 cover).
"""

import math
import os
from collections import deque
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = "/home/antigravity/chronos-foundry"
ART_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/b97c2e19-f2e9-45bf-aed9-c08fda99a817"
OUT_ASSETS = os.path.join(ROOT, "public", "assets")
OUT_MEDIA = os.path.join(ROOT, "media")
SCRATCH = os.path.join(ART_DIR, "scratch")
os.makedirs(OUT_ASSETS, exist_ok=True)
os.makedirs(OUT_MEDIA, exist_ok=True)
os.makedirs(SCRATCH, exist_ok=True)

SPRITE_SIZE = 384
SS = 768  # 2x supersample for procedural PBR sprites


# ─────────────────────────────────────────────────────────────────────────────
# 1. Background Optimization & H1-H4 Alpha Matting
# ─────────────────────────────────────────────────────────────────────────────

def optimize_bg(src_name: str, dst_name: str, size=(1600, 900)):
    img = Image.open(os.path.join(ART_DIR, src_name)).convert("RGB")
    img = img.resize(size, Image.Resampling.LANCZOS)
    img.save(os.path.join(OUT_ASSETS, dst_name), quality=86, optimize=True)
    return img


def extract_on_black(src_path: str, out_path: str, thresh_low=10, thresh_high=32, pad_frac=0.075, interior_seeds=None):
    """BFS flood-fill from borders (and optional interior seed points) to remove pure black
    background while keeping dark interior crevices 100% opaque. Smoothly anti-aliases edges."""
    img = Image.open(src_path).convert("RGB")
    arr = np.asarray(img, dtype=np.float32)
    h, w, _ = arr.shape
    maxc = arr.max(axis=2)

    # Consider near-black pixels eligible for outer flood-fill
    bg_candidate = maxc <= thresh_high

    visited = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        if bg_candidate[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if bg_candidate[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if bg_candidate[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if bg_candidate[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    # Optional normalized (fx, fy) interior pure-black hole seeds (e.g. crown arch openings)
    if interior_seeds:
        for fx, fy in interior_seeds:
            sx, sy = int(fx * w), int(fy * h)
            # Search small 7x7 window for pure black seed
            found = False
            for dy in range(-12, 13, 2):
                for dx in range(-12, 13, 2):
                    ny, nx = sy + dy, sx + dx
                    if 0 <= ny < h and 0 <= nx < w and maxc[ny, nx] <= 12 and not visited[ny, nx]:
                        visited[ny, nx] = True
                        q.append((ny, nx))
                        found = True
                        break
                if found:
                    break

    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and bg_candidate[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    alpha = np.where(visited, 0.0, 255.0).astype(np.float32)

    # Soften boundary band connected to exterior for silky edges
    alpha_img = Image.fromarray(alpha.astype(np.uint8), mode="L")
    eroded = np.asarray(alpha_img.filter(ImageFilter.MinFilter(5)), dtype=np.float32)
    dilated = np.asarray(alpha_img.filter(ImageFilter.MaxFilter(5)), dtype=np.float32)
    edge_band = (dilated > 0) & (eroded < 255)

    # Ramp alpha smoothly on exterior edge band based on brightness
    soft_a = np.clip((maxc - thresh_low) / max(1.0, (thresh_high + 10 - thresh_low)), 0.0, 1.0) * 255.0
    final_alpha = alpha.copy()
    # Exterior semi-black pixels smoothly fade
    mask_ext = edge_band & visited
    final_alpha[mask_ext] = np.minimum(soft_a[mask_ext], 110.0) * (maxc[mask_ext] > thresh_low)
    mask_int = edge_band & (~visited)
    final_alpha[mask_int] = np.maximum(soft_a[mask_int], np.where(maxc[mask_int] > thresh_high * 0.65, 255.0, 0.0))

    # Slight feather blur to eliminate jaggies
    alpha_pil = Image.fromarray(np.clip(final_alpha, 0, 255).astype(np.uint8), mode="L")
    alpha_pil = alpha_pil.filter(ImageFilter.GaussianBlur(radius=0.8))

    # Mild color un-premultiplication on semi-transparent fringe so no black halo
    fa = np.asarray(alpha_pil, dtype=np.float32) / 255.0
    rgb = arr.copy()
    fringe = (fa > 0.02) & (fa < 0.92)
    scale = np.where(fringe, np.clip(1.0 / np.maximum(fa, 0.35), 1.0, 1.8), 1.0)
    rgb = np.clip(rgb * scale[:, :, None], 0, 255).astype(np.uint8)

    rgba = np.dstack([rgb, np.asarray(alpha_pil, dtype=np.uint8)])
    out_im = Image.fromarray(rgba, mode="RGBA")

    # Trim to content bbox & fit uniformly inside SPRITE_SIZE square
    bbox = out_im.getbbox()
    if bbox:
        cropped = out_im.crop(bbox)
        cw, ch = cropped.size
        target_inner = int(SPRITE_SIZE * (1.0 - 2.0 * pad_frac))
        ratio = min(target_inner / cw, target_inner / ch)
        nw, nh = max(1, int(cw * ratio)), max(1, int(ch * ratio))
        resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (SPRITE_SIZE, SPRITE_SIZE), (0, 0, 0, 0))
        canvas.paste(resized, ((SPRITE_SIZE - nw) // 2, (SPRITE_SIZE - nh) // 2), resized)
        out_im = canvas

    out_im.save(out_path, optimize=True)
    return out_im


# ─────────────────────────────────────────────────────────────────────────────
# 2. PBR Procedural Brass + Faceted Gemstone Renderer (numpy vector math)
# ─────────────────────────────────────────────────────────────────────────────

def make_grid(size=SS):
    lin = np.linspace(-1.0, 1.0, size, dtype=np.float32)
    xx, yy = np.meshgrid(lin, lin)
    r = np.sqrt(xx * xx + yy * yy)
    ang = np.arctan2(yy, xx)
    return xx, yy, r, ang


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0 + 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def shade_metal(height, mask, xx, yy, base_col=(0.80, 0.61, 0.27), dark_col=(0.24, 0.16, 0.06),
                spec_col=(1.0, 0.94, 0.76), brush_strength=0.06, ao_blur=0.0):
    """Heightfield PBR brushed-brass/bronze shader with dual lights + Fresnel rim."""
    dy, dx = np.gradient(height)
    scale = 46.0
    nx = -dx * scale
    ny = -dy * scale
    nz = np.ones_like(height)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nx *= inv_len
    ny *= inv_len
    nz *= inv_len

    # Primary warm overhead-left key light
    lx, ly, lz = -0.50, -0.62, 0.60
    ndotl1 = np.clip(nx * lx + ny * ly + nz * lz, 0.0, 1.0)
    hx, hy, hz = lx, ly, lz + 1.0
    hlen = math.sqrt(hx * hx + hy * hy + hz * hz)
    ndoth1 = np.clip((nx * hx + ny * hy + nz * hz) / hlen, 0.0, 1.0)
    spec1 = np.power(ndoth1, 34.0) * 1.15 + np.power(ndoth1, 8.0) * 0.25

    # Secondary warm bounce light bottom-right
    l2x, l2y, l2z = 0.65, 0.58, 0.48
    ndotl2 = np.clip(nx * l2x + ny * l2y + nz * l2z, 0.0, 1.0)
    h2x, h2y, h2z = l2x, l2y, l2z + 1.0
    h2len = math.sqrt(h2x * h2x + h2y * h2y + h2z * h2z)
    spec2 = np.power(np.clip((nx * h2x + ny * h2y + nz * h2z) / h2len, 0.0, 1.0), 22.0) * 0.42

    # Subtle radial brushed grain
    r = np.sqrt(xx * xx + yy * yy)
    ang = np.arctan2(yy, xx)
    grain = (
        np.sin(r * 240.0) * 0.4
        + np.sin(r * 510.0 + ang * 3.0) * 0.35
        + np.sin(ang * 42.0 + r * 60.0) * 0.25
    ) * brush_strength

    # Height-based ambient occlusion
    ao = np.clip(0.35 + height * 0.85, 0.25, 1.10)
    fresnel = np.power(1.0 - np.clip(nz, 0.0, 1.0), 2.5)

    bc = np.array(base_col, dtype=np.float32)
    dc = np.array(dark_col, dtype=np.float32)
    sc = np.array(spec_col, dtype=np.float32)

    lit = 0.16 + 0.82 * ndotl1 + 0.34 * ndotl2 + grain
    col = (dc[None, None, :] * (1.0 - np.clip(lit * ao, 0, 1))[:, :, None]
           + bc[None, None, :] * np.clip(lit * ao, 0, 1.15)[:, :, None])
    col += sc[None, None, :] * (spec1 + spec2 + fresnel * 0.26)[:, :, None]

    # Sharp dark antique contour for crisp readability
    edge_ao = smoothstep(0.0, 0.14, height)
    col *= (0.45 + 0.55 * edge_ao)[:, :, None]

    out = np.zeros((height.shape[0], height.shape[1], 4), dtype=np.float32)
    out[:, :, :3] = np.clip(col, 0.0, 1.0)
    out[:, :, 3] = np.clip(mask, 0.0, 1.0)
    return out


def composite_over(dst, src):
    """Alpha composite src RGBA float32 [0..1] over dst RGBA float32 [0..1]."""
    sa = src[:, :, 3:4]
    da = dst[:, :, 3:4]
    out_a = sa + da * (1.0 - sa)
    out_rgb = (src[:, :, :3] * sa + dst[:, :, :3] * da * (1.0 - sa)) / np.maximum(out_a, 1e-6)
    return np.concatenate([np.clip(out_rgb, 0.0, 1.0), np.clip(out_a, 0.0, 1.0)], axis=2)


def add_glow(dst, glow_rgb, strength_map):
    """Additive colored bloom glow."""
    g = np.array(glow_rgb, dtype=np.float32)[None, None, :] * np.clip(strength_map, 0, 1)[:, :, None]
    out = dst.copy()
    out[:, :, :3] = np.clip(out[:, :, :3] + g, 0.0, 1.0)
    out[:, :, 3] = np.clip(np.maximum(out[:, :, 3], np.clip(strength_map * 0.85, 0, 1)), 0.0, 1.0)
    return out


def poly_sdf(xx, yy, pts):
    """Signed distance to convex polygon (negative inside, positive outside), winding-agnostic."""
    # Compute signed area to normalize winding
    area = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        area += x1 * y2 - x2 * y1
    if area < 0:
        pts = list(reversed(pts))

    min_d2 = np.full_like(xx, 1e9)
    inside = np.ones(xx.shape, dtype=bool)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        ex, ey = x2 - x1, y2 - y1
        wx, wy = xx - x1, yy - y1
        t = np.clip((wx * ex + wy * ey) / (ex * ex + ey * ey + 1e-8), 0.0, 1.0)
        dx = wx - ex * t
        dy = wy - ey * t
        d2 = dx * dx + dy * dy
        min_d2 = np.minimum(min_d2, d2)
        cross = ex * wy - ey * wx
        inside &= (cross >= 0)
    d = np.sqrt(min_d2)
    return np.where(inside, -d, d)


def regular_poly(n, radius, rot=0.0, aspect=(1.0, 1.0)):
    pts = []
    for i in range(n):
        a = rot + 2.0 * math.pi * i / n
        pts.append((math.cos(a) * radius * aspect[0], math.sin(a) * radius * aspect[1]))
    return pts


def shade_gem_polygon(xx, yy, outer_pts, table_scale=0.58, palette=None, seed_shift=0.0):
    """Renders a radiant cut gemstone with true individual triangular crown & pavilion facets,
    internal glowing caustics, depth refraction, and sharp white specular sparkles."""
    if palette is None:
        palette = {
            "deep": (0.28, 0.02, 0.05),
            "mid": (0.86, 0.09, 0.17),
            "bright": (1.0, 0.36, 0.38),
            "caustic": (1.0, 0.72, 0.56),
        }

    n = len(outer_pts)
    table_pts = [(p[0] * table_scale, p[1] * table_scale) for p in outer_pts]
    sd_outer = poly_sdf(xx, yy, outer_pts)
    sd_table = poly_sdf(xx, yy, table_pts)

    mask = smoothstep(0.012, -0.008, sd_outer)

    # Start with glowing deep-to-bright internal gradient
    deep = np.array(palette["deep"], dtype=np.float32)
    mid = np.array(palette["mid"], dtype=np.float32)
    bright = np.array(palette["bright"], dtype=np.float32)
    caustic = np.array(palette["caustic"], dtype=np.float32)

    r_norm = np.clip(np.sqrt(xx * xx + yy * yy) / 0.55, 0.0, 1.2)
    # Offset internal caustic toward bottom-right (opposite top-left key light!)
    c_dist = np.sqrt((xx - 0.14) ** 2 + (yy - 0.16) ** 2)
    c_glow = np.exp(-c_dist * c_dist * 10.5)

    rgb = np.broadcast_to(deep[None, None, :] * 0.45 + mid[None, None, :] * 0.65, (xx.shape[0], xx.shape[1], 3)).copy()
    # Individual faceted crown bevels
    ang = np.arctan2(yy, xx)
    lx, ly, lz = -0.52, -0.60, 0.61

    for i in range(n):
        ox1, oy1 = outer_pts[i]
        ox2, oy2 = outer_pts[(i + 1) % n]
        tx1, ty1 = table_pts[i]
        tx2, ty2 = table_pts[(i + 1) % n]
        # Quad facet split into 2 crisp triangles for real brilliant-cut shimmer
        tris = [
            ((ox1, oy1), (ox2, oy2), (tx1, ty1), 0.12),
            ((ox2, oy2), (tx2, ty2), (tx1, ty1), -0.08),
        ]
        for (ax, ay), (bx, by), (cx, cy), twist in tris:
            # Barycentric-like inside test for convex triangle (ensure CCW)
            cross_chk = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
            if cross_chk < 0:
                bx, by, cx, cy = cx, cy, bx, by
            c1 = (bx - ax) * (yy - ay) - (by - ay) * (xx - ax)
            c2 = (cx - bx) * (yy - by) - (cy - by) * (xx - bx)
            c3 = (ax - cx) * (yy - cy) - (ay - cy) * (xx - cx)
            tri_m = (c1 >= 0) & (c2 >= 0) & (c3 >= 0) & (sd_outer <= 0.01) & (sd_table >= -0.005)
            if not np.any(tri_m):
                continue
            mx = (ax + bx + cx) / 3.0
            my = (ay + by + cy) / 3.0
            fn_len = math.sqrt(mx * mx + my * my + 0.08)
            fnx = (mx / fn_len) * 0.82 + twist
            fny = (my / fn_len) * 0.82 - twist * 0.6
            fnz = 0.56
            fl = math.sqrt(fnx * fnx + fny * fny + fnz * fnz)
            fnx, fny, fnz = fnx / fl, fny / fl, fnz / fl

            ndotl = max(0.0, fnx * lx + fny * ly + fnz * lz)
            # Crisp internal pavilion reflection variation
            pav = 0.5 + 0.5 * math.sin(i * 2.1 + twist * 14.0 + seed_shift)
            hx, hy, hz = lx, ly, lz + 1.0
            hl = math.sqrt(hx * hx + hy * hy + hz * hz)
            spec = max(0.0, (fnx * hx + fny * hy + fnz * hz) / hl) ** 26.0
            col_f = deep * (0.28 + 0.25 * (1.0 - pav)) + mid * (0.50 + 0.45 * ndotl) + bright * (0.55 * pav * (0.3 + 0.7 * ndotl))
            col_f += np.array([1.0, 0.98, 0.95]) * (spec * 1.15)
            # Subtle rim darken for razor-sharp facet ridge lines
            rgb[tri_m] = np.clip(col_f, 0.0, 1.0)

    # Bright flat table facets with internal geometric star glow
    tab_m = sd_table < 0
    if np.any(tab_m):
        star = 0.5 + 0.5 * np.cos(ang * n + seed_shift)
        # Sharp crisp linear diagonal window gleam across the table
        gleam_pos = (xx * 0.72 + yy * 0.68) + 0.09
        gleam = np.exp(-gleam_pos * gleam_pos * 95.0) * 0.36
        tab_col = (deep[None, None, :] * 0.16
                   + mid[None, None, :] * (0.48 + 0.22 * star[:, :, None])
                   + bright[None, None, :] * (0.34 + 0.30 * c_glow[:, :, None])
                   + caustic[None, None, :] * (0.42 * c_glow[:, :, None])
                   + gleam[:, :, None])
        # Subtle inner facet crosslines
        inner_diag = np.exp(-(np.abs(np.sin(ang * (n / 2.0) + seed_shift)) * r_norm * 45.0)) * 0.16
        tab_col += bright[None, None, :] * inner_diag[:, :, None]
        rgb = np.where(tab_m[:, :, None], np.clip(tab_col, 0.0, 1.0), rgb)

    # Crisp specular sparkle glint top-left of crown table
    sp1 = np.exp(-(((xx + 0.16) ** 2 + (yy + 0.18) ** 2) * 320.0))
    sp2 = np.exp(-(((xx + 0.16) ** 2 * 40.0) + ((yy + 0.18) ** 2 * 1800.0)))
    sp3 = np.exp(-(((xx + 0.16) ** 2 * 1800.0) + ((yy + 0.18) ** 2 * 40.0)))
    spark = np.clip(sp1 * 1.1 + (sp2 + sp3) * 0.65, 0.0, 1.3)
    rgb = np.clip(rgb + spark[:, :, None] * np.array([1.0, 0.99, 0.95])[None, None, :], 0.0, 1.0)

    # Thin crisp bevel ridge line along table & outer silhouette
    ridge_t = np.exp(-((sd_table * 145.0) ** 2)) * 0.40
    rgb = np.clip(rgb + ridge_t[:, :, None] * caustic[None, None, :], 0.0, 1.0)
    edge_dark = smoothstep(-0.002, -0.045, sd_outer)
    rgb *= (0.58 + 0.42 * edge_dark)[:, :, None]

    out = np.zeros((xx.shape[0], xx.shape[1], 4), dtype=np.float32)
    out[:, :, :3] = rgb
    out[:, :, 3] = mask
    return out


def add_rivets(canvas, xx, yy, coords, r_rivet=0.042, base=(0.92, 0.76, 0.40), dark=(0.24, 0.15, 0.05)):
    for cx, cy in coords:
        d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
        m = smoothstep(r_rivet + 0.008, r_rivet - 0.006, d)
        h = np.sqrt(np.clip(1.0 - (d / r_rivet) ** 2, 0.0, 1.0)) * 0.08
        riv = shade_metal(h, m, xx - cx, yy - cy, base_col=base, dark_col=dark, brush_strength=0.0)
        canvas = composite_over(canvas, riv)
    return canvas


def gear_radius(ang, base_r, teeth=8, tooth_h=0.11, sharpness=4.5):
    wave = np.tanh(np.cos(ang * teeth) * sharpness) * 0.5 + 0.5
    return base_r + wave * tooth_h


def finish_sprite(rgba_float, out_path, target_size=SPRITE_SIZE, glow_color=None, glow_rad=18):
    rgba8 = (np.clip(rgba_float, 0.0, 1.0) * 255.0).astype(np.uint8)
    im = Image.fromarray(rgba8, mode="RGBA")
    if glow_color is not None:
        # Add subtle aura beneath sprite inside safe margins
        glow_layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
        a = im.split()[3].filter(ImageFilter.GaussianBlur(glow_rad))
        gc = Image.new("RGBA", im.size, (*glow_color, 255))
        glow_layer.paste(gc, (0, 0), a)
        im = Image.alpha_composite(glow_layer, im)

    # Fit cleanly inside SPRITE_SIZE with uniform margin
    bbox = im.getbbox()
    if bbox:
        cropped = im.crop(bbox)
        cw, ch = cropped.size
        inner = int(target_size * 0.87)
        ratio = min(inner / cw, inner / ch)
        nw, nh = max(1, int(cw * ratio)), max(1, int(ch * ratio))
        resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (target_size, target_size), (0, 0, 0, 0))
        canvas.paste(resized, ((target_size - nw) // 2, (target_size - nh) // 2), resized)
        im = canvas
    else:
        im = im.resize((target_size, target_size), Image.Resampling.LANCZOS)
    im.save(out_path, optimize=True)
    return im


def build_l1_ruby():
    """L1: Octagon crimson ruby encased in heavy antique brass 8-tooth cogwheel bezel."""
    xx, yy, r, ang = make_grid()
    canvas = np.zeros((SS, SS, 4), dtype=np.float32)
    outer_r = gear_radius(ang + math.pi / 8.0, 0.60, teeth=8, tooth_h=0.135, sharpness=5.5)
    inner_r = 0.43
    m_gear = smoothstep(0.014, -0.008, r - outer_r) * smoothstep(-0.010, 0.010, r - inner_r)
    h_edge_o = np.clip((outer_r - r) / 0.09, 0.0, 1.0)
    h_edge_i = np.clip((r - inner_r) / 0.06, 0.0, 1.0)
    h_gear = np.sin(np.minimum(h_edge_o, h_edge_i) * math.pi * 0.5) * 0.14
    # Engraved ring groove
    groove = np.exp(-(((r - 0.535) / 0.016) ** 2)) * 0.032
    h_gear = np.maximum(0.0, h_gear - groove) * m_gear
    canvas = composite_over(canvas, shade_metal(h_gear, m_gear, xx, yy,
                                                base_col=(0.84, 0.63, 0.27), dark_col=(0.22, 0.14, 0.05)))
    # Deep ruby bezel socket glow
    glow = np.exp(-((r / 0.56) ** 4)) * 0.35
    canvas = add_glow(canvas, (0.95, 0.15, 0.20), glow * (1.0 - m_gear * 0.4))
    # Octagon Ruby Gem
    pts = regular_poly(8, 0.485, rot=math.pi / 8.0)
    gem = shade_gem_polygon(xx, yy, pts, table_scale=0.56, seed_shift=0.3, palette={
        "deep": (0.30, 0.01, 0.04), "mid": (0.86, 0.07, 0.14),
        "bright": (1.0, 0.33, 0.36), "caustic": (1.0, 0.72, 0.60),
    })
    canvas = composite_over(canvas, gem)
    riv_pts = [(math.cos(i * math.pi / 4.0) * 0.535, math.sin(i * math.pi / 4.0) * 0.535) for i in range(8)]
    canvas = add_rivets(canvas, xx, yy, riv_pts, r_rivet=0.034)
    return finish_sprite(canvas, os.path.join(OUT_ASSETS, "L1.png"), glow_color=(220, 40, 60), glow_rad=16)


def build_l2_amber():
    """L2: Diamond-lozenge amber sunstone crystal framed in burnished copper Art Deco claws."""
    xx, yy, r, ang = make_grid()
    canvas = np.zeros((SS, SS, 4), dtype=np.float32)
    outer_pts = [(0.0, -0.78), (0.64, 0.0), (0.0, 0.78), (-0.64, 0.0)]
    inner_pts = [(0.0, -0.60), (0.49, 0.0), (0.0, 0.60), (-0.49, 0.0)]
    sd_o = poly_sdf(xx, yy, outer_pts)
    sd_i = poly_sdf(xx, yy, inner_pts)
    m_frame = smoothstep(0.014, -0.008, sd_o) * smoothstep(-0.010, 0.010, sd_i)
    h_frame = np.sin(np.clip(np.minimum(-sd_o, sd_i) / 0.075, 0.0, 1.0) * math.pi * 0.5) * 0.15
    canvas = composite_over(canvas, shade_metal(h_frame, m_frame, xx, yy,
                                                base_col=(0.86, 0.55, 0.25), dark_col=(0.24, 0.11, 0.04)))
    # Art Deco side fins / corner points
    fin_pts = [(0.0, -0.86), (0.14, -0.62), (-0.14, -0.62)]
    for rot_k in range(4):
        ca, sa = math.cos(rot_k * math.pi / 2.0), math.sin(rot_k * math.pi / 2.0)
        sc = 1.0 if rot_k % 2 == 0 else 0.85
        f = [(px * ca - py * sa * sc, px * sa + py * ca * sc) for px, py in fin_pts]
        sdf = poly_sdf(xx, yy, f)
        mf = smoothstep(0.012, -0.008, sdf)
        hf = np.sin(np.clip(-sdf / 0.055, 0.0, 1.0) * math.pi * 0.5) * 0.16
        canvas = composite_over(canvas, shade_metal(hf, mf, xx, yy,
                                                    base_col=(0.94, 0.72, 0.34), dark_col=(0.28, 0.16, 0.05)))
    # Fiery amber diamond crystal
    gem_pts = [(0.0, -0.61), (0.50, 0.0), (0.0, 0.61), (-0.50, 0.0)]
    gem = shade_gem_polygon(xx, yy, gem_pts, table_scale=0.52, seed_shift=1.1, palette={
        "deep": (0.36, 0.12, 0.01), "mid": (0.94, 0.45, 0.04),
        "bright": (1.0, 0.78, 0.18), "caustic": (1.0, 0.96, 0.62),
    })
    canvas = composite_over(canvas, gem)
    canvas = add_rivets(canvas, xx, yy, [(0.0, -0.68), (0.55, 0.0), (0.0, 0.68), (-0.55, 0.0)], r_rivet=0.038)
    return finish_sprite(canvas, os.path.join(OUT_ASSETS, "L2.png"), glow_color=(245, 145, 35), glow_rad=16)


def build_l3_jade():
    """L3: Faceted teardrop jade-emerald gem inside verdigris bronze pendulum collar."""
    xx, yy, r, ang = make_grid()
    canvas = np.zeros((SS, SS, 4), dtype=np.float32)

    # Custom teardrop polygon (pointy top, lush round base)
    def teardrop(scale, y_off=0.06):
        pts = []
        steps = 12
        for i in range(steps):
            t = i / steps
            a = -math.pi / 2.0 + t * 2.0 * math.pi
            # Pinched top
            s = math.sin(a)
            c = math.cos(a)
            pinch = 1.0 - 0.56 * max(0.0, -s) ** 1.4
            px = c * 0.55 * scale * pinch
            py = (s * 0.66 - 0.06 * (s * s)) * scale + y_off
            pts.append((px, py))
        return pts

    outer_t = teardrop(1.08, 0.09)
    inner_t = teardrop(0.86, 0.10)
    sd_o = poly_sdf(xx, yy, outer_t)
    sd_i = poly_sdf(xx, yy, inner_t)
    m_f = smoothstep(0.014, -0.008, sd_o) * smoothstep(-0.010, 0.010, sd_i)
    h_f = np.sin(np.clip(np.minimum(-sd_o, sd_i) / 0.075, 0.0, 1.0) * math.pi * 0.5) * 0.145
    canvas = composite_over(canvas, shade_metal(h_f, m_f, xx, yy,
                                                base_col=(0.48, 0.72, 0.54), dark_col=(0.10, 0.22, 0.16),
                                                spec_col=(0.95, 0.90, 0.66)))
    # Top pendulum bail ring
    rd = np.sqrt(xx * xx + (yy + 0.68) ** 2)
    m_bail = smoothstep(0.012, -0.008, rd - 0.15) * smoothstep(-0.010, 0.010, rd - 0.07)
    h_bail = np.sin(np.clip(np.minimum(0.15 - rd, rd - 0.07) / 0.04, 0.0, 1.0) * math.pi * 0.5) * 0.14
    canvas = composite_over(canvas, shade_metal(h_bail, m_bail, xx, yy + 0.68,
                                                base_col=(0.88, 0.70, 0.34), dark_col=(0.24, 0.16, 0.06)))
    # Jade teardrop gemstone
    gem = shade_gem_polygon(xx, yy, teardrop(0.87, 0.10), table_scale=0.56, seed_shift=2.2, palette={
        "deep": (0.02, 0.24, 0.15), "mid": (0.08, 0.76, 0.46),
        "bright": (0.40, 0.98, 0.68), "caustic": (0.76, 1.0, 0.86),
    })
    canvas = composite_over(canvas, gem)
    # Brass collar band near apex
    band_m = smoothstep(0.01, -0.006, np.abs(yy + 0.28) - 0.055) * smoothstep(0.01, -0.006, np.abs(xx) - 0.27)
    h_b = np.sin(np.clip((0.055 - np.abs(yy + 0.28)) / 0.05, 0, 1) * math.pi * 0.5) * 0.12
    canvas = composite_over(canvas, shade_metal(h_b, band_m, xx, yy,
                                                base_col=(0.90, 0.71, 0.35), dark_col=(0.25, 0.16, 0.06)))
    canvas = add_rivets(canvas, xx, yy, [(-0.20, -0.28), (0.0, -0.28), (0.20, -0.28)], r_rivet=0.028)
    return finish_sprite(canvas, os.path.join(OUT_ASSETS, "L3.png"), glow_color=(40, 210, 130), glow_rad=16)


def build_l4_cobalt():
    """L4: Tall hexagonal cobalt sapphire prism strapped in brushed brass cross-bands."""
    xx, yy, r, ang = make_grid()
    canvas = np.zeros((SS, SS, 4), dtype=np.float32)
    outer_pts = regular_poly(6, 0.72, rot=math.pi / 2.0, aspect=(0.88, 1.06))
    inner_pts = regular_poly(6, 0.56, rot=math.pi / 2.0, aspect=(0.88, 1.06))
    sd_o = poly_sdf(xx, yy, outer_pts)
    sd_i = poly_sdf(xx, yy, inner_pts)
    m_f = smoothstep(0.014, -0.008, sd_o) * smoothstep(-0.010, 0.010, sd_i)
    h_f = np.sin(np.clip(np.minimum(-sd_o, sd_i) / 0.072, 0.0, 1.0) * math.pi * 0.5) * 0.15
    canvas = composite_over(canvas, shade_metal(h_f, m_f, xx, yy,
                                                base_col=(0.84, 0.65, 0.30), dark_col=(0.20, 0.14, 0.06)))
    gem = shade_gem_polygon(xx, yy, inner_pts, table_scale=0.58, seed_shift=3.4, palette={
        "deep": (0.04, 0.10, 0.34), "mid": (0.14, 0.44, 0.94),
        "bright": (0.46, 0.76, 1.0), "caustic": (0.78, 0.94, 1.0),
    })
    canvas = composite_over(canvas, gem)
    # Diagonal brass straps over corners (leaves center vivid sapphire open)
    for (x1, y1), (x2, y2) in [
        ((-0.52, -0.34), (-0.30, -0.52)),
        ((0.52, -0.34), (0.30, -0.52)),
        ((-0.52, 0.34), (-0.30, 0.52)),
        ((0.52, 0.34), (0.30, 0.52)),
    ]:
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2
        d = np.sqrt((xx - mx) ** 2 + (yy - my) ** 2)
        m_c = smoothstep(0.11, 0.085, d)
        h_c = np.sin(np.clip((0.11 - d) / 0.08, 0, 1) * math.pi * 0.5) * 0.13
        canvas = composite_over(canvas, shade_metal(h_c, m_c, xx - mx, yy - my,
                                                    base_col=(0.94, 0.76, 0.40), dark_col=(0.24, 0.16, 0.06)))
    riv_pts = [(p[0] * 0.89, p[1] * 0.89) for p in outer_pts]
    canvas = add_rivets(canvas, xx, yy, riv_pts, r_rivet=0.036)
    return finish_sprite(canvas, os.path.join(OUT_ASSETS, "L4.png"), glow_color=(56, 145, 250), glow_rad=16)


def build_l5_moonstone():
    """L5: Pearlescent ivory moonstone crescent nestled in a delicate geared bronze ring."""
    xx, yy, r, ang = make_grid()
    canvas = np.zeros((SS, SS, 4), dtype=np.float32)
    outer_r = gear_radius(ang, 0.62, teeth=12, tooth_h=0.075, sharpness=4.0)
    inner_r = 0.50
    m_ring = smoothstep(0.012, -0.008, r - outer_r) * smoothstep(-0.008, 0.008, r - inner_r)
    h_ring = np.sin(np.clip(np.minimum(outer_r - r, r - inner_r) / 0.055, 0, 1) * math.pi * 0.5) * 0.13
    canvas = composite_over(canvas, shade_metal(h_ring, m_ring, xx, yy,
                                                base_col=(0.76, 0.59, 0.34), dark_col=(0.20, 0.14, 0.07)))
    # Sculpted crescent moonstone (circle A minus shifted circle B)
    d_a = np.sqrt((xx + 0.02) ** 2 + (yy - 0.04) ** 2) - 0.45
    d_b = np.sqrt((xx - 0.00) ** 2 + (yy + 0.19) ** 2) - 0.36
    sd_c = np.maximum(d_a, -d_b)
    m_c = smoothstep(0.014, -0.008, sd_c)
    h_c = np.sin(np.clip(-sd_c / 0.14, 0.0, 1.0) * math.pi * 0.5) * 0.18
    # Opalescent pearlescent ivory shade
    moon = shade_metal(h_c, m_c, xx, yy,
                       base_col=(0.94, 0.91, 0.84), dark_col=(0.48, 0.45, 0.40),
                       spec_col=(1.0, 0.99, 0.96), brush_strength=0.025)
    # Subtle warm champagne & cool silver iridescence sheen
    irid = 0.5 + 0.5 * np.sin((xx * 6.0 - yy * 5.0))
    moon[:, :, 0] = np.clip(moon[:, :, 0] + irid * 0.06, 0, 1)
    moon[:, :, 2] = np.clip(moon[:, :, 2] + (1.0 - irid) * 0.07, 0, 1)
    canvas = composite_over(canvas, moon)
    # Small gold central star emblem nestled in crescent hollow
    star_r = 0.14 * (0.48 + 0.52 * np.abs(np.cos(np.arctan2(yy + 0.16, xx) * 2.0)))
    ds = np.sqrt(xx * xx + (yy + 0.16) ** 2) - star_r
    ms = smoothstep(0.012, -0.008, ds)
    hs = np.sin(np.clip(-ds / 0.055, 0, 1) * math.pi * 0.5) * 0.13
    canvas = composite_over(canvas, shade_metal(hs, ms, xx, yy + 0.16,
                                                base_col=(0.99, 0.84, 0.42), dark_col=(0.35, 0.22, 0.05)))
    canvas = add_rivets(canvas, xx, yy,
                        [(math.cos(i * math.pi / 3.0) * 0.56, math.sin(i * math.pi / 3.0) * 0.56) for i in range(6)],
                        r_rivet=0.028)
    return finish_sprite(canvas, os.path.join(OUT_ASSETS, "L5.png"), glow_color=(235, 225, 200), glow_rad=14)


def build_scatter_orrery():
    """S: Blazing Astral Orrery — miniature nested golden armillary rings orbiting a radiant sun."""
    xx, yy, r, ang = make_grid()
    canvas = np.zeros((SS, SS, 4), dtype=np.float32)

    # Solar flare corona rays radiating behind rings
    rays = np.power(0.5 + 0.5 * np.cos(ang * 12.0), 4.0) * 0.7 + np.power(0.5 + 0.5 * np.cos(ang * 6.0 + 0.5), 6.0) * 0.6
    corona = np.exp(-r * r * 4.2) * (0.55 + rays * 0.85)
    canvas = add_glow(canvas, (1.0, 0.68, 0.18), corona * 0.92)
    core_halo = np.exp(-r * r * 14.0)
    canvas = add_glow(canvas, (1.0, 0.96, 0.80), core_halo * 0.95)

    # Outer engraved brass ring with 12 sun spikes
    spike_r = gear_radius(ang, 0.66, teeth=12, tooth_h=0.14, sharpness=2.4)
    m_out = smoothstep(0.012, -0.008, r - spike_r) * smoothstep(-0.008, 0.008, r - 0.57)
    h_out = np.sin(np.clip(np.minimum(spike_r - r, r - 0.57) / 0.055, 0, 1) * math.pi * 0.5) * 0.15
    canvas = composite_over(canvas, shade_metal(h_out, m_out, xx, yy,
                                                base_col=(1.0, 0.80, 0.34), dark_col=(0.30, 0.16, 0.04),
                                                spec_col=(1.0, 0.98, 0.85)))

    # Tilted elliptical armillary ring 1 & ring 2
    for tilt, bcol, dcol in [
        (0.55, (0.98, 0.78, 0.34), (0.28, 0.15, 0.04)),
        (-0.55, (0.92, 0.64, 0.28), (0.24, 0.12, 0.03)),
    ]:
        ca, sa = math.cos(tilt), math.sin(tilt)
        rx = xx * ca - yy * sa
        ry = xx * sa + yy * ca
        er = np.sqrt((rx / 0.56) ** 2 + (ry / 0.24) ** 2)
        me = smoothstep(0.06, -0.02, np.abs(er - 1.0) - 0.085)
        he = np.sin(np.clip((0.12 - np.abs(er - 1.0)) / 0.10, 0, 1) * math.pi * 0.5) * 0.13
        canvas = composite_over(canvas, shade_metal(he, me, rx, ry, base_col=bcol, dark_col=dcol))

    # Blazing golden sun core sphere
    rs = r / 0.27
    ms = smoothstep(1.04, 0.96, rs)
    sz = np.sqrt(np.clip(1.0 - rs * rs, 0.0, 1.0))
    sun = np.zeros((SS, SS, 4), dtype=np.float32)
    sun[:, :, 0] = np.clip(0.95 + sz * 0.18, 0, 1)
    sun[:, :, 1] = np.clip(0.45 + sz * 0.56, 0, 1)
    sun[:, :, 2] = np.clip(0.08 + np.power(sz, 2.2) * 0.88, 0, 1)
    sun[:, :, 3] = ms
    canvas = composite_over(canvas, sun)

    # Orbiting colored planetary beads (ruby, emerald, sapphire)
    planets = [
        (0.47, -0.22, 0.065, (0.98, 0.20, 0.26)),
        (-0.46, 0.24, 0.060, (0.16, 0.90, 0.56)),
        (0.24, 0.44, 0.055, (0.28, 0.64, 1.0)),
    ]
    for px, py, pr, pcol in planets:
        dp = np.sqrt((xx - px) ** 2 + (yy - py) ** 2) / pr
        mp = smoothstep(1.08, 0.88, dp)
        pz = np.sqrt(np.clip(1.0 - dp * dp, 0, 1))
        nd = np.clip((-(xx - px) / pr * 0.5 - (yy - py) / pr * 0.6 + pz * 0.65), 0, 1)
        pl = np.zeros((SS, SS, 4), dtype=np.float32)
        pl[:, :, 0] = np.clip(pcol[0] * (0.35 + 0.85 * nd) + (nd ** 8) * 0.8, 0, 1)
        pl[:, :, 1] = np.clip(pcol[1] * (0.35 + 0.85 * nd) + (nd ** 8) * 0.8, 0, 1)
        pl[:, :, 2] = np.clip(pcol[2] * (0.35 + 0.85 * nd) + (nd ** 8) * 0.8, 0, 1)
        pl[:, :, 3] = mp
        canvas = composite_over(canvas, pl)

    return finish_sprite(canvas, os.path.join(OUT_ASSETS, "S.png"), glow_color=(255, 195, 65), glow_rad=24)


def build_multiplier_orb():
    """M: Clean glass alchemical plasma orb in brass gear ring — clear center for live numeric value."""
    xx, yy, r, ang = make_grid()
    canvas = np.zeros((SS, SS, 4), dtype=np.float32)

    # Outer warm golden plasma halo
    canvas = add_glow(canvas, (1.0, 0.58, 0.14), np.exp(-((r - 0.56) ** 2) * 32.0) * 0.65)

    # Outer brass geared equatorial frame
    outer_r = gear_radius(ang, 0.64, teeth=16, tooth_h=0.055, sharpness=4.0)
    m_ring = smoothstep(0.012, -0.008, r - outer_r) * smoothstep(-0.008, 0.008, r - 0.52)
    h_ring = np.sin(np.clip(np.minimum(outer_r - r, r - 0.52) / 0.055, 0, 1) * math.pi * 0.5) * 0.15
    canvas = composite_over(canvas, shade_metal(h_ring, m_ring, xx, yy,
                                                base_col=(0.94, 0.72, 0.30), dark_col=(0.24, 0.14, 0.04)))

    # Glass dome interior: dark warm espresso-bronze center so bold white/gold multiplier reads at 100% contrast!
    rg = r / 0.53
    mg = smoothstep(1.02, 0.96, rg)
    swirl = np.sin(ang * 5.0 + rg * 8.0) * 0.5 + 0.5
    rim_fire = np.power(np.clip(rg, 0.0, 1.0), 2.8)
    orb = np.zeros((SS, SS, 4), dtype=np.float32)
    orb[:, :, 0] = np.clip(0.18 + rim_fire * (0.78 + 0.22 * swirl) + np.exp(-rg * rg * 5.0) * 0.12, 0, 1)
    orb[:, :, 1] = np.clip(0.09 + rim_fire * (0.42 + 0.25 * swirl) + np.exp(-rg * rg * 5.0) * 0.06, 0, 1)
    orb[:, :, 2] = np.clip(0.03 + rim_fire * 0.10, 0, 1)
    # Glossy curved top-left glass reflection crescent
    glass_d = np.sqrt((xx + 0.18) ** 2 + (yy + 0.21) ** 2)
    gloss = np.exp(-((glass_d - 0.12) ** 2) * 140.0) * smoothstep(0.05, -0.25, xx + yy + 0.24) * 0.52
    orb[:, :, :3] = np.clip(orb[:, :, :3] + gloss[:, :, None], 0, 1)
    orb[:, :, 3] = mg
    canvas = composite_over(canvas, orb)

    # 4 cardinal brass mounting brackets/rivets
    cardinal = [(0.59, 0.0), (-0.59, 0.0), (0.0, 0.59), (0.0, -0.59)]
    canvas = add_rivets(canvas, xx, yy, cardinal, r_rivet=0.058, base=(0.99, 0.80, 0.40), dark=(0.24, 0.14, 0.04))
    return finish_sprite(canvas, os.path.join(OUT_ASSETS, "M.png"), glow_color=(255, 165, 50), glow_rad=20)


def build_catalyst_core():
    """C: Aether Catalyst Core — symmetrical brass Tesla diamond emitter with electric turquoise crystal."""
    xx, yy, r, ang = make_grid()
    canvas = np.zeros((SS, SS, 4), dtype=np.float32)

    # Electric cyan aura
    canvas = add_glow(canvas, (0.14, 0.94, 0.88), np.exp(-r * r * 5.0) * 0.72)

    # Outer winged brass Tesla diamond chassis
    wings = [
        [(0.0, -0.84), (0.20, -0.40), (0.0, -0.20), (-0.20, -0.40)],
        [(0.0, 0.84), (0.20, 0.40), (0.0, 0.20), (-0.20, 0.40)],
        [(0.84, 0.0), (0.40, 0.20), (0.20, 0.0), (0.40, -0.20)],
        [(-0.84, 0.0), (-0.40, 0.20), (-0.20, 0.0), (-0.40, -0.20)],
    ]
    for pts in wings:
        sd = poly_sdf(xx, yy, pts)
        mw = smoothstep(0.012, -0.008, sd)
        hw = np.sin(np.clip(-sd / 0.075, 0, 1) * math.pi * 0.5) * 0.15
        canvas = composite_over(canvas, shade_metal(hw, mw, xx, yy,
                                                    base_col=(0.90, 0.72, 0.34), dark_col=(0.20, 0.15, 0.06),
                                                    spec_col=(0.82, 1.0, 0.98)))

    # Diagonal containment struts ring
    m_ring = smoothstep(0.012, -0.008, np.abs(r - 0.48) - 0.045)
    h_ring = np.sin(np.clip((0.055 - np.abs(r - 0.48)) / 0.045, 0, 1) * math.pi * 0.5) * 0.12
    canvas = composite_over(canvas, shade_metal(h_ring, m_ring, xx, yy,
                                                base_col=(0.84, 0.66, 0.32), dark_col=(0.18, 0.16, 0.12)))

    # Incandescent turquoise-cyan crystal diamond core
    core_pts = regular_poly(4, 0.42, rot=0.0)
    gem = shade_gem_polygon(xx, yy, core_pts, table_scale=0.50, seed_shift=0.7, palette={
        "deep": (0.02, 0.24, 0.32), "mid": (0.06, 0.80, 0.86),
        "bright": (0.50, 1.0, 0.98), "caustic": (0.90, 1.0, 1.0),
    })
    canvas = composite_over(canvas, gem)

    # Crisp glowing cyan lightning arcs on diagonals
    for da in [math.pi / 4, 3 * math.pi / 4, -math.pi / 4, -3 * math.pi / 4]:
        d_ang = np.abs(np.sin(ang - da))
        bolt = np.exp(-((d_ang * r * 35.0) ** 2)) * smoothstep(0.26, 0.34, r) * smoothstep(0.64, 0.50, r)
        canvas = add_glow(canvas, (0.48, 1.0, 0.98), bolt * 0.95)

    canvas = add_rivets(canvas, xx, yy, [(0.0, -0.58), (0.0, 0.58), (0.58, 0.0), (-0.58, 0.0)], r_rivet=0.042,
                        base=(0.98, 0.82, 0.44), dark=(0.24, 0.14, 0.05))
    return finish_sprite(canvas, os.path.join(OUT_ASSETS, "C.png"), glow_color=(35, 240, 230), glow_rad=24)


# ─────────────────────────────────────────────────────────────────────────────
# 3. Preview Sheet & Stake Engine Studio Media Assets (3:4 Tile, 16:9 Cover)
# ─────────────────────────────────────────────────────────────────────────────

def build_preview_sheet(sprites: dict):
    order = ["H1", "H2", "H3", "H4", "L1", "L2", "L3", "L4", "L5", "S", "M", "C"]
    cols, rows = 6, 2
    cell = 200
    sheet = Image.new("RGBA", (cols * cell, rows * cell * 2), (24, 20, 17, 255))
    draw = ImageDraw.Draw(sheet)
    # Bottom half: warm foundry amber surface to check edge transparency!
    draw.rectangle([0, rows * cell, cols * cell, rows * cell * 2], fill=(92, 62, 34, 255))
    for i, key in enumerate(order):
        cx = (i % cols) * cell
        cy = (i // cols) * cell
        sp = sprites[key].resize((176, 176), Image.Resampling.LANCZOS)
        sheet.paste(sp, (cx + 12, cy + 12), sp)
        sheet.paste(sp, (cx + 12, cy + rows * cell + 12), sp)
        draw.text((cx + 8, cy + 4), key, fill=(245, 210, 130, 255))
        draw.text((cx + 8, cy + rows * cell + 4), key, fill=(255, 240, 200, 255))
    out = os.path.join(SCRATCH, "sprite_sheet_preview.png")
    sheet.convert("RGB").save(out, quality=95)
    print("Saved sprite preview sheet:", out)


def render_title_lockup(canvas: Image.Image, center_x: int, top_y: int, scale=1.0):
    """Renders crisp antique-gold embossed serif title lockup onto media art."""
    # Fallback serif font cleanly using DejaVu/Noto Serif if available (Pillow reads TTF/OTF)
    font_candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
        "/usr/share/fonts/truetype/noto/NotoSerif-Bold.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSerifBold.ttf",
    ]
    font_path = next((p for p in font_candidates if os.path.exists(p)), None)
    f_big = ImageFont.truetype(font_path, int(92 * scale)) if font_path else ImageFont.load_default()
    f_sub = ImageFont.truetype(font_path, int(36 * scale)) if font_path else ImageFont.load_default()

    overlay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    t1 = "CHRONOS"
    t2 = "FOUNDRY"
    for idx, (text, fnt, dy, col) in enumerate([
        (t1, f_big, 0, (255, 224, 140, 255)),
        (t2, f_big, int(86 * scale), (242, 168, 60, 255)),
        ("CLOCKWORK ALCHEMY", f_sub, int(190 * scale), (235, 220, 185, 255)),
    ]):
        bbox = d.textbbox((0, 0), text, font=fnt)
        tw = bbox[2] - bbox[0]
        x = center_x - tw // 2
        y = top_y + dy
        # Heavy shadow + brass stroke
        d.text((x + 4, y + 6), text, font=fnt, fill=(10, 6, 3, 230))
        d.text((x, y), text, font=fnt, fill=col, stroke_width=max(2, int(4 * scale)), stroke_fill=(44, 24, 8, 255))
    return Image.alpha_composite(canvas, overlay)


def stamp_orb(orb_im: Image.Image, label="500×"):
    """Stamps crisp glowing gold/ivory multiplier text onto promo M orb for media art."""
    out = orb_im.copy()
    font_candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
    ]
    font_path = next((p for p in font_candidates if os.path.exists(p)), None)
    f = ImageFont.truetype(font_path, 58) if font_path else ImageFont.load_default()
    d = ImageDraw.Draw(out)
    bb = d.textbbox((0, 0), label, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    x = (out.width - tw) // 2 - bb[0]
    y = (out.height - th) // 2 - bb[1]
    d.text((x + 3, y + 4), label, font=f, fill=(20, 8, 2, 235))
    d.text((x, y), label, font=f, fill=(255, 240, 178, 255), stroke_width=4, stroke_fill=(68, 28, 4, 255))
    return out


def build_media_art(bg_bonus: Image.Image, sprites: dict):
    promo_m = stamp_orb(sprites["M"], "500×")
    # 1. 3:4 Game Tile (900x1200)
    tw, th = 900, 1200
    src_w, src_h = bg_bonus.size
    crop_w = int(src_h * (tw / th))
    left = (src_w - crop_w) // 2
    tile = bg_bonus.crop((left, 0, left + crop_w, src_h)).resize((tw, th), Image.Resampling.LANCZOS).convert("RGBA")
    # Dark vignette top & bottom for title pop
    vig = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    vd = ImageDraw.Draw(vig)
    for y in range(th):
        a = 0
        if y < 340:
            a = int(175 * (1.0 - y / 340.0) ** 1.3)
        elif y > 760:
            a = int(215 * ((y - 760) / 440.0) ** 1.2)
        if a > 0:
            vd.line([(0, y), (tw, y)], fill=(12, 7, 4, a))
    tile = Image.alpha_composite(tile, vig)
    # Hero symbols clustered dynamically
    for key, sz, x, y in [
        ("S", 380, 260, 170),
        ("H2", 340, 48, 385),
        ("H3", 320, 532, 390),
        ("H1", 495, 202, 305),
        ("C", 225, 615, 615),
        ("M", 225, 72, 620),
    ]:
        src_sp = promo_m if key == "M" else sprites[key]
        sp = src_sp.resize((sz, sz), Image.Resampling.LANCZOS)
        tile.paste(sp, (x, y), sp)
    tile = render_title_lockup(tile, tw // 2, 860, scale=1.05)
    tile.convert("RGB").save(os.path.join(OUT_MEDIA, "tile_3x4.png"), quality=95)

    # 2. 16:9 Cover Banner (1920x1080)
    cw, ch = 1920, 1080
    cov = bg_bonus.resize((cw, ch), Image.Resampling.LANCZOS).convert("RGBA")
    vig2 = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    vd2 = ImageDraw.Draw(vig2)
    for x in range(cw):
        a = int(165 * max(0.0, 1.0 - x / 980.0) ** 1.4)
        vd2.line([(x, 0), (x, ch)], fill=(12, 7, 4, a))
    cov = Image.alpha_composite(cov, vig2)
    for key, sz, x, y in [
        ("S", 460, 1180, 80),
        ("H4", 350, 1010, 440),
        ("H2", 380, 1460, 420),
        ("H1", 560, 1130, 250),
        ("C", 250, 985, 195),
        ("M", 255, 1555, 175),
    ]:
        src_sp = promo_m if key == "M" else sprites[key]
        sp = src_sp.resize((sz, sz), Image.Resampling.LANCZOS)
        cov.paste(sp, (x, y), sp)
    cov = render_title_lockup(cov, 510, 390, scale=1.35)
    cov.convert("RGB").save(os.path.join(OUT_MEDIA, "cover_16x9.png"), quality=95)


def main():
    print("Optimizing backgrounds...")
    optimize_bg("bg_base_1798228414260.jpg", "bg_base.jpg")
    bg_bonus = optimize_bg("bg_bonus_1798228416512.jpg", "bg_bonus.jpg")

    print("Extracting H1-H4 sprites with clean border BFS alpha matting...")
    sprites = {
        "H1": extract_on_black(
            os.path.join(ART_DIR, "sym_h1_crown_1798228421248.jpg"),
            os.path.join(OUT_ASSETS, "H1.png"),
            interior_seeds=[(0.24, 0.50), (0.37, 0.43), (0.63, 0.43), (0.76, 0.50), (0.45, 0.36), (0.55, 0.36)],
        ),
        "H2": extract_on_black(os.path.join(ART_DIR, "sym_h2_hourglass_1798228424618.jpg"), os.path.join(OUT_ASSETS, "H2.png")),
        "H3": extract_on_black(os.path.join(ART_DIR, "sym_h3_compass_1798228418221.jpg"), os.path.join(OUT_ASSETS, "H3.png")),
        "H4": extract_on_black(os.path.join(ART_DIR, "sym_h4_astrolabe_1798228424810.jpg"), os.path.join(OUT_ASSETS, "H4.png")),
    }

    print("Rendering supersampled PBR sprites for L1-L5, S, M, C...")
    sprites["L1"] = build_l1_ruby()
    sprites["L2"] = build_l2_amber()
    sprites["L3"] = build_l3_jade()
    sprites["L4"] = build_l4_cobalt()
    sprites["L5"] = build_l5_moonstone()
    sprites["S"] = build_scatter_orrery()
    sprites["M"] = build_multiplier_orb()
    sprites["C"] = build_catalyst_core()

    build_preview_sheet(sprites)
    build_media_art(bg_bonus, sprites)
    print("ALL assets built successfully!")


if __name__ == "__main__":
    main()
