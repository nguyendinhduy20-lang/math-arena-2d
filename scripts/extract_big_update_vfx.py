#!/usr/bin/env python3
"""
BIG UPDATE (v1.6.0) Asset Processor — Part 3: 26 High-Res Skill VFX Sprites.
Pure Pillow:
- Strips Gemini corner sparkle watermark
- Converts Pikachu's opaque black-bg lightning (#02) cleanly to transparent luminous alpha
- Orients directional attacks (beams, drills, spears, tsunamis) to face RIGHT (+X) so
  ArenaRenderer can cleanly mirror them by projectile velocity direction
- Trims tight alpha bounds and resizes cleanly to max_dim = 440px (fast 60 FPS GPU blit!)
- Generates verify_26_vfx.jpg contact sheet over checkerboard/dark arena backdrop.
"""
from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw

RAW_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/418f8ec0-8466-4693-b897-4ad503982a90/scratch/big_update/raw"
)
SCRATCH_OUT = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/418f8ec0-8466-4693-b897-4ad503982a90/scratch/big_update"
)
VFX_OUT = Path("/home/antigravity/math-arena-2d/public/assets/vfx")

# Spec: (raw_idx, out_name, flip_x, rotate_ccw_deg, black_to_alpha)
VFX_SPECS: list[tuple[int, str, bool, float, bool]] = [
    (1,  "vfx_mewtwo_psychic.png",       False,   0.0, False),
    (2,  "vfx_pikachu_thunder.png",      False,   0.0, True),   # solid black bg -> luminous alpha!
    (3,  "vfx_snorlax_slam.png",         False,   0.0, False),
    (13, "vfx_law_room.png",             False,   0.0, False),
    (14, "vfx_zoro_asura.png",           False,   0.0, False),  # Zoro T2
    (15, "vfx_katakuri_drill.png",       True,   50.0, False),  # thrust horizontally RIGHT (+X)
    (16, "vfx_zoro_haki_slash.png",      False,   0.0, False),  # Zoro T1
    (18, "vfx_rocklee_gates.png",        False,   0.0, False),  # Rock Lee T1 & T2
    (19, "vfx_luffy_red_hawk.png",       False,   0.0, False),  # Luffy T1 & T2 (blasts RIGHT!)
    (20, "vfx_ahri_orb.png",             False,   0.0, False),
    (22, "vfx_zed_shadow.png",           True,    0.0, False),  # leading crimson slash -> RIGHT
    (24, "vfx_yasuo_tornado.png",        False,   0.0, False),
    (25, "vfx_leesin_dragon.png",        False,   0.0, False),
    (27, "vfx_dieuthuyen_lotus.png",     False,   0.0, False),
    (28, "vfx_lubo_dragon.png",          False,   0.0, False),
    (30, "vfx_chudu_phoenix.png",        False,   0.0, False),
    (32, "vfx_tumaay_bagua.png",         False,   0.0, False),
    (38, "vfx_naruto_rasenshuriken.png", False,   0.0, False),
    (40, "vfx_sasuke_chidori.png",       False,   0.0, False),
    (41, "vfx_gaara_sandwave.png",       True,    0.0, False),  # sand tsunami crests RIGHT (+X)
    (43, "vfx_trieuvan_dragon.png",      True,   52.0, False),  # silver dragon spear thrusts RIGHT
    (45, "vfx_quanvu_dragon.png",        False,   0.0, False),
    (47, "vfx_truongphi_viper.png",      True,   50.0, False),  # crimson viper bolt thrusts RIGHT
    (49, "vfx_giacatluong_bagua.png",    False,   0.0, False),
    (55, "vfx_goku_kamehameha.png",      True,   48.0, False),  # Kamehameha beam blasts RIGHT (+X)
    (56, "vfx_buu_majin.png",            False,   0.0, False),
]


def strip_gemini_sparkle(im: Image.Image, black_bg: bool = False) -> Image.Image:
    rgba = im.convert("RGBA")
    w, h = rgba.size
    x0 = int(w * 0.87)
    y0 = int(h * 0.90)
    fill = (0, 0, 0, 255) if black_bg else (0, 0, 0, 0)
    rgba.paste(Image.new("RGBA", (w - x0, h - y0), fill), (x0, y0))
    return rgba


def black_bg_to_alpha(im: Image.Image) -> Image.Image:
    """Convert luminous lightning on dark background into radial-feathered pure alpha transparency."""
    work = im.convert("RGB")
    scale = 480 / max(work.width, work.height)
    work = work.resize((max(1, int(work.width * scale)), max(1, int(work.height * scale))), Image.Resampling.LANCZOS)
    w, h = work.size
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    src_px = work.load()
    dst_px = out.load()

    cx, cy = w * 0.5, h * 0.5
    rx, ry = w * 0.49, h * 0.49

    for y in range(h):
        dy = (y - cy) / ry
        for x in range(w):
            dx = (x - cx) / rx
            dist = (dx * dx + dy * dy) ** 0.5
            if dist >= 1.0:
                continue
            radial_fade = 1.0 if dist <= 0.62 else max(0.0, (1.0 - dist) / 0.38) ** 1.4
            r, g, b = src_px[x, y]
            mx = max(r, g, b)
            # Remove dim brown/amber ambient rectangular glow; keep crisp bright electric arcs
            if mx <= 68:
                continue
            norm = (mx - 68) / 187.0
            a_f = min(1.0, (norm ** 1.35) * radial_fade)
            a = int(round(a_f * 255))
            if a <= 3:
                continue
            inv = 255.0 / max(32.0, float(mx))
            nr = min(255, int(round(r * inv)))
            ng = min(255, int(round(g * inv)))
            nb = min(255, int(round(b * inv)))
            dst_px[x, y] = (nr, ng, nb, a)
    return out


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


def main() -> None:
    VFX_OUT.mkdir(parents=True, exist_ok=True)
    thumbs: list[tuple[str, Image.Image]] = []

    for raw_idx, out_name, flip_x, rot_ccw, black_bg in VFX_SPECS:
        raw_path = next(RAW_DIR.glob(f"{raw_idx:02d}_*.png"))
        with Image.open(raw_path) as src:
            clean = strip_gemini_sparkle(src, black_bg=black_bg)
            if black_bg:
                work = black_bg_to_alpha(clean)
            else:
                work = trim_alpha(clean, alpha_thresh=14, pad=10)

            if flip_x:
                work = work.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            if abs(rot_ccw) > 0.1:
                work = work.rotate(rot_ccw, resample=Image.Resampling.BICUBIC, expand=True)
                work = trim_alpha(work, alpha_thresh=14, pad=6)

            max_dim = 440
            if max(work.width, work.height) > max_dim:
                s = max_dim / max(work.width, work.height)
                work = work.resize(
                    (max(1, int(round(work.width * s))), max(1, int(round(work.height * s)))),
                    Image.Resampling.LANCZOS,
                )

        out_path = VFX_OUT / out_name
        work.save(out_path, optimize=True)
        print(f"  OK {out_name:30s} <- #{raw_idx:02d} size={work.size}", flush=True)

        th = work.copy()
        th.thumbnail((200, 190), Image.Resampling.LANCZOS)
        thumbs.append((out_name.replace("vfx_", "").replace(".png", ""), th))

    # Build verification contact sheet (6x5 = 30 slots for 26 VFX)
    cols, rows = 6, 5
    cw, ch, lh = 220, 200, 26
    sheet = Image.new("RGB", (cols * cw, rows * (ch + lh)), (18, 22, 32))
    draw = ImageDraw.Draw(sheet)
    for i, (lbl, im) in enumerate(thumbs):
        r, c = divmod(i, cols)
        x0, y0 = c * cw, r * (ch + lh)
        # Mid-blue-gray backdrop so both dark edges and bright glows are immediately obvious!
        draw.rectangle([x0 + 4, y0 + lh, x0 + cw - 4, y0 + lh + ch - 4], fill=(44, 58, 78))
        # Subtle right-arrow indicator at top-right to verify forward +X orientation
        draw.text((x0 + cw - 24, y0 + lh + 4), "->", fill=(120, 220, 255))
        sheet.paste(im, (x0 + (cw - im.width) // 2, y0 + lh + (ch - im.height) // 2), im)
        draw.text((x0 + 8, y0 + 6), lbl, fill=(255, 224, 110))

    out_sheet = SCRATCH_OUT / "verify_26_vfx.jpg"
    sheet.save(out_sheet, quality=90)
    print(f"Saved {out_sheet}", flush=True)


if __name__ == "__main__":
    main()
