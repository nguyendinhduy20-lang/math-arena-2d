#!/usr/bin/env python3
"""
BIG UPDATE (v1.6.0) Asset Processor — Part 2: 17 High-Res Weapon Sprites (from 16 source images).
Pure Pillow:
- Strips Gemini corner sparkle
- Uses connected-component labeling to cleanly isolate blades from scabbards / split dual weapons
- Computes exact PCA principal-axis orientation so every elongated weapon aligns vertically TIP-UP (0 deg)
  with grip at bottom and weapon tip at top (matching SkeletalRenderer.ts convention!)
- Produces verify_17_weapons.jpg contact sheet with centerline and TIP/GRIP guides.
"""
from __future__ import annotations

import math
from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

RAW_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/418f8ec0-8466-4693-b897-4ad503982a90/scratch/big_update/raw"
)
SCRATCH_OUT = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/418f8ec0-8466-4693-b897-4ad503982a90/scratch/big_update"
)
WEAPONS_OUT = Path("/home/antigravity/math-arena-2d/public/assets/weapons")


def strip_gemini_sparkle(im: Image.Image) -> Image.Image:
    rgba = im.convert("RGBA")
    w, h = rgba.size
    x0 = int(w * 0.87)
    y0 = int(h * 0.90)
    rgba.paste(Image.new("RGBA", (w - x0, h - y0), (0, 0, 0, 0)), (x0, y0))
    return rgba


def find_components(rgba: Image.Image, alpha_thresh: int = 24, scale: int = 4, min_area: int = 120):
    """Find major connected components on a downsampled mask; return list sorted by area desc.
    Each item: dict(area, cx, cy, bbox_small, mask_small, sw, sh).
    """
    w, h = rgba.size
    sw, sh = max(1, w // scale), max(1, h // scale)
    a_small = rgba.getchannel("A").resize((sw, sh), Image.Resampling.BILINEAR)
    px = a_small.load()

    visited = bytearray(sw * sh)
    comps = []
    for y in range(sh):
        for x in range(sw):
            idx = y * sw + x
            if visited[idx] or px[x, y] <= alpha_thresh:
                continue
            q = deque([(x, y)])
            visited[idx] = 1
            pts = []
            minx = maxx = x
            miny = maxy = y
            sx = sy = 0
            while q:
                cx, cy = q.popleft()
                pts.append((cx, cy))
                sx += cx
                sy += cy
                if cx < minx: minx = cx
                if cx > maxx: maxx = cx
                if cy < miny: miny = cy
                if cy > maxy: maxy = cy
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < sw and 0 <= ny < sh:
                        nidx = ny * sw + nx
                        if not visited[nidx] and px[nx, ny] > alpha_thresh:
                            visited[nidx] = 1
                            q.append((nx, ny))
            area = len(pts)
            if area >= min_area:
                comps.append(
                    {
                        "area": area,
                        "cx": (sx / area) / sw,
                        "cy": (sy / area) / sh,
                        "bbox": (minx / sw, miny / sh, (maxx + 1) / sw, (maxy + 1) / sh),
                        "pts": pts,
                        "sw": sw,
                        "sh": sh,
                    }
                )
    comps.sort(key=lambda c: c["area"], reverse=True)
    return comps


def isolate_component(rgba: Image.Image, comp: dict, dilate_px: int = 3) -> Image.Image:
    """Create a full-resolution RGBA image containing ONLY pixels belonging to `comp`."""
    sw, sh = comp["sw"], comp["sh"]
    m_small = Image.new("L", (sw, sh), 0)
    mpx = m_small.load()
    for x, y in comp["pts"]:
        mpx[x, y] = 255
    # Slight dilation so antialiased soft glow/edges around the blade stay 100% intact
    if dilate_px > 0:
        m_small = m_small.filter(ImageFilter.MaxFilter(dilate_px * 2 + 1))
    m_full = m_small.resize(rgba.size, Image.Resampling.BILINEAR)

    r, g, b, a = rgba.split()
    # Multiply original alpha by component mask
    a_px = a.load()
    m_px = m_full.load()
    w, h = rgba.size
    out_a = Image.new("L", (w, h), 0)
    oa_px = out_a.load()
    for y in range(h):
        for x in range(w):
            mv = m_px[x, y]
            if mv > 0:
                av = a_px[x, y]
                oa_px[x, y] = (av * mv) // 255
    return Image.merge("RGBA", (r, g, b, out_a))


def trim_alpha(im: Image.Image, alpha_thresh: int = 12, pad: int = 6) -> Image.Image:
    mask = im.getchannel("A").point(lambda v: 255 if v > alpha_thresh else 0)
    bbox = mask.getbbox()
    if not bbox:
        return im
    return im.crop(
        (
            max(0, bbox[0] - pad),
            max(0, bbox[1] - pad),
            min(im.width, bbox[2] + pad),
            min(im.height, bbox[3] + pad),
        )
    )


def compute_principal_axis_deg(im: Image.Image) -> float:
    """Compute major axis angle in degrees relative to vertical (0 = already vertical).
    Returns angle in (-90, +90] where positive means tilted toward top-right / bottom-left,
    negative means tilted toward top-left / bottom-right.
    """
    small_w = 160
    small_h = max(16, int(round(im.height * (small_w / max(1, im.width)))))
    a = im.getchannel("A").resize((small_w, small_h), Image.Resampling.BILINEAR)
    px = a.load()
    xs = []
    ys = []
    for y in range(small_h):
        for x in range(small_w):
            if px[x, y] > 32:
                xs.append(x)
                ys.append(y)
    if len(xs) < 10:
        return 0.0
    mx = sum(xs) / len(xs)
    my = sum(ys) / len(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    # Major eigenvector angle from +X axis (screen coords: +X right, +Y down)
    theta = 0.5 * math.atan2(2.0 * sxy, sxx - syy)
    # Vector (vx, vy) = (cos(theta), sin(theta)) points along major axis.
    # Make sure vector points UP (vy < 0) so angle is relative to UP (0, -1):
    vx, vy = math.cos(theta), math.sin(theta)
    if vy > 0:
        vx, vy = -vx, -vy
    # Angle from UP (0, -1): atan2(vx, -vy) -> positive = tilted right, negative = tilted left
    return math.degrees(math.atan2(vx, -vy))


def normalize_weapon(
    im: Image.Image,
    tip_dir: str,
    target_h: int = 512,
    is_radial: bool = False,
    manual_angle_deg: float | None = None,
) -> Image.Image:
    """
    Orient weapon so TIP points straight UP (0 deg) and GRIP is at BOTTOM!
    tip_dir: 'TL' (top-left), 'TR' (top-right), 'BL' (bottom-left), 'BR' (bottom-right), 'UP' (already up), 'RADIAL'
    """
    trimmed = trim_alpha(im, alpha_thresh=14, pad=8)
    if is_radial or tip_dir == "RADIAL":
        # Keep centered square 512x512
        m = max(trimmed.width, trimmed.height)
        sq = Image.new("RGBA", (m, m), (0, 0, 0, 0))
        sq.paste(trimmed, ((m - trimmed.width) // 2, (m - trimmed.height) // 2))
        return sq.resize((target_h, target_h), Image.Resampling.LANCZOS)

    if manual_angle_deg is not None:
        rot_ccw = manual_angle_deg
    else:
        tilt_from_up = compute_principal_axis_deg(trimmed)
        # Note: PIL.Image.rotate(angle) rotates COUNTER-CLOCKWISE!
        # If vector points UP-RIGHT (tilt > 0), rotating CCW by +tilt aligns it straight UP!
        # If vector points UP-LEFT (tilt < 0), rotating CCW by +tilt (i.e. CW by |tilt|) aligns it straight UP!
        rot_ccw = tilt_from_up
        # If the actual TIP was at the BOTTOM end (BL or BR), add 180 degrees to flip tip to TOP!
        if tip_dir in ("BL", "BR"):
            rot_ccw += 180.0

    rotated = trimmed.rotate(rot_ccw, resample=Image.Resampling.BICUBIC, expand=True)
    rotated = trim_alpha(rotated, alpha_thresh=14, pad=4)

    scale = target_h / max(1, rotated.height)
    new_w = max(1, int(round(rotated.width * scale)))
    return rotated.resize((new_w, target_h), Image.Resampling.LANCZOS)


def pick_comp(comps: list[dict], selector: str) -> dict:
    """Pick a specific major connected component using spatial selector (ignoring tiny stray petals/sparks)."""
    major = [c for c in comps if c["area"] >= comps[0]["area"] * 0.22]
    if not major:
        major = comps[:1]
    if selector == "largest":
        return major[0]
    if selector == "upper_right":
        return max(major[:4], key=lambda c: c["cx"] - c["cy"])
    if selector == "leftmost":
        return min(major[:4], key=lambda c: c["cx"])
    if selector == "rightmost":
        return max(major[:4], key=lambda c: c["cx"])
    if selector == "top_left_sword":
        return min(major[:5], key=lambda c: c["cx"] + c["cy"])
    if selector == "second_sword":
        ordered = sorted(major[:5], key=lambda c: c["cx"] + c["cy"])
        return ordered[1] if len(ordered) > 1 else ordered[0]
    return major[0]


# Spec: (raw_idx, out_filename, selector, tip_dir, manual_angle_deg)
WEAPON_SPECS: list[tuple[int, str, str, str, float | None]] = [
    # 1. Mewtwo Psychic Spoon (spoon bowl at TL, handle at BR)
    (4,  "mewtwo_spoon.png",         "largest",        "TL", None),
    # 2. Zed Shadow Blade (2 identical blades; pick leftmost; blade tip at BL, wrist gauntlet at TR)
    (21, "zed_shadow_blade.png",     "leftmost",       "BL", None),
    # 3. Yasuo Ionian Wind Blade (katana is upper_right vs scabbard; hilt at TL, tip at BR)
    (23, "ionian_wind_blade.png",    "upper_right",    "BR", None),
    # 4. Lu Bu Sky Piercer Halberd (halberd tip at TL, shaft at BR)
    (26, "sky_piercer_halberd.png",  "largest",        "TL", None),
    # 5. Chu Du Sword (sword is upper_right vs red scabbard; hilt at TL, tip at BR)
    (29, "chu_du_jian.png",          "upper_right",    "BR", None),
    # 6. Sima Yi Dark Feathered Fan (fan at TR, handle/tassel at BL)
    (31, "dark_feathered_staff.png", "largest",        "TR", None),
    # 7. Diao Chan Twin Pink Fans (pick leftmost fuller open fan; rotate CW -26 deg so silk fan opens straight UP)
    (33, "dieuthuyen_fan.png",       "leftmost",       "UP", -26.0),
    # 8. Sasuke Kusanagi (sword is upper_right vs black scabbard; tip at TL, hilt at BR)
    (39, "sasuke_kusanagi.png",      "upper_right",    "TL", None),
    # 9. Sasuke Fuma Shuriken (4-blade symmetrical star)
    (42, "fuma_shuriken.png",        "largest",        "RADIAL", None),
    # 10. Quan Vu Green Dragon Guandao (blade at TL, shaft at BR)
    (44, "quanvu_guandao.png",       "largest",        "TL", None),
    # 11. Truong Phi Serpent Spear (wavy tip at TL, shaft at BR)
    (46, "serpent_spear.png",        "largest",        "TL", None),
    # 12. Gia Cat Luong White Feather Fan (fan at TL, handle/tassel at BR)
    (48, "zhugeliang_fan.png",       "largest",        "TL", None),
    # 13. Trieu Van Silver Dragon Spear (spear tip at TL, shaft at BR)
    (50, "dragon_spear.png",         "largest",        "TL", None),
    # 14a. Zoro Wado Ichimonji (topmost-left sword in #57; white hilt at TR, tip at BL)
    (57, "wado_ichimonji.png",       "top_left_sword", "BL", None),
    # 14b. Zoro Sandai Kitetsu (2nd sword in #57; red hilt at TR, blade tip at BL)
    (57, "sandai_kitetsu.png",       "second_sword",   "BL", None),
    # 15. Katakuri Mogura Trident (trident tip at TL, shaft at BR)
    (58, "katakuri_mogura.png",      "largest",        "TL", None),
    # 16. Law Kikoku (katana is upper_right vs spotted scabbard; hilt at TL, tip at BR)
    (59, "kikoku.png",               "upper_right",    "BR", None),
]


def main() -> None:
    WEAPONS_OUT.mkdir(parents=True, exist_ok=True)
    cache_raw: dict[int, tuple[Image.Image, list[dict]]] = {}
    thumbs: list[tuple[str, Image.Image]] = []

    for raw_idx, out_name, selector, tip_dir, manual_deg in WEAPON_SPECS:
        if raw_idx not in cache_raw:
            raw_path = next(RAW_DIR.glob(f"{raw_idx:02d}_*.png"))
            with Image.open(raw_path) as src:
                clean = strip_gemini_sparkle(src)
            comps = find_components(clean, alpha_thresh=28, scale=4, min_area=90)
            cache_raw[raw_idx] = (clean, comps)
            comp_desc = ", ".join(
                f"#{i}(area={c['area']}, cx={c['cx']:.2f}, cy={c['cy']:.2f})"
                for i, c in enumerate(comps[:5])
            )
            print(f"[RAW #{raw_idx:02d}] {len(comps)} comps: {comp_desc}", flush=True)

        clean, comps = cache_raw[raw_idx]
        if len(comps) > 1 and selector != "largest":
            chosen = pick_comp(comps, selector)
            isolated = isolate_component(clean, chosen, dilate_px=2)
        elif len(comps) > 1 and raw_idx in (21, 33):
            chosen = pick_comp(comps, selector)
            isolated = isolate_component(clean, chosen, dilate_px=2)
        else:
            isolated = clean

        final_im = normalize_weapon(
            isolated,
            tip_dir=tip_dir,
            target_h=512,
            is_radial=(tip_dir == "RADIAL"),
            manual_angle_deg=manual_deg,
        )
        out_path = WEAPONS_OUT / out_name
        final_im.save(out_path, optimize=True)
        print(f"  OK {out_name:28s} <- #{raw_idx:02d} ({selector:14s}, tip={tip_dir:6s}) size={final_im.size}", flush=True)

        th = final_im.copy()
        th.thumbnail((190, 260), Image.Resampling.LANCZOS)
        thumbs.append((out_name.replace(".png", ""), th))

    # Build verification contact sheet (6x3 = 18 slots for 17 weapons)
    cols, rows = 6, 3
    cw, ch, lh = 210, 280, 28
    sheet = Image.new("RGB", (cols * cw, rows * (ch + lh)), (20, 24, 34))
    draw = ImageDraw.Draw(sheet)
    for i, (lbl, im) in enumerate(thumbs):
        r, c = divmod(i, cols)
        x0, y0 = c * cw, r * (ch + lh)
        draw.rectangle([x0 + 4, y0 + lh, x0 + cw - 4, y0 + lh + ch - 4], fill=(38, 46, 60))
        # Center vertical guide + TIP (top green) / GRIP (bottom orange) lines
        mid_x = x0 + cw // 2
        draw.line([mid_x, y0 + lh + 6, mid_x, y0 + lh + ch - 10], fill=(70, 90, 120), width=1)
        draw.line([x0 + 14, y0 + lh + 10, x0 + cw - 14, y0 + lh + 10], fill=(60, 230, 130), width=2)
        draw.line([x0 + 14, y0 + lh + ch - 12, x0 + cw - 14, y0 + lh + ch - 12], fill=(255, 160, 40), width=2)
        sheet.paste(im, (mid_x - im.width // 2, y0 + lh + (ch - im.height) // 2), im)
        draw.text((x0 + 8, y0 + 7), lbl, fill=(255, 224, 110))

    out_sheet = SCRATCH_OUT / "verify_17_weapons.jpg"
    sheet.save(out_sheet, quality=90)
    print(f"Saved {out_sheet}", flush=True)


if __name__ == "__main__":
    main()
