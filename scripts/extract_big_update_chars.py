#!/usr/bin/env python3
"""
BIG UPDATE (v1.6.0) Asset Processor — Part 1: 25 Dynamic-Stance Character Sprites & Portraits.
Pure Pillow (zero numpy dependency): strips the Gemini corner sparkle, trims clean alpha bounds,
normalizes sprites to h=768px with feet anchored to bottom edge, and crops crisp 384x384
face-centered portraits.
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
CHARS_OUT = Path("/home/antigravity/math-arena-2d/public/assets/characters")

# Map: raw_idx -> (Char_folder, character_id, optional portrait tuning (cx_frac, cy_frac, crop_size_frac))
CHARACTER_MAP: list[tuple[int, str, str, tuple[float, float, float] | None]] = [
    # One Piece (4)
    (65, "Char_01", "OP_ZORO", None),
    (67, "Char_05", "OP_LUFFY", None),
    (64, "Char_13", "OP_LAW", None),
    (66, "Char_21", "OP_KATAKURI", None),
    # Naruto (4)
    (36, "Char_02", "NR_GAARA", None),
    (37, "Char_03", "NR_NARUTO", None),
    (34, "Char_04", "NR_SASUKE", None),
    (35, "Char_19", "NR_ROCKLEE", None),
    # Tam Quoc (8)
    (51, "Char_06", "TQ_LUBO", (0.58, 0.25, 0.44)),       # plumes arch left -> bias right onto face
    (60, "Char_07", "TQ_QUANVU", None),
    (63, "Char_08", "TQ_TRIEUVAN", None),
    (61, "Char_09", "TQ_TRUONGPHI", None),
    (52, "Char_10", "TQ_CHUDU", None),
    (53, "Char_11", "TQ_TUMAAY", None),
    (62, "Char_12", "TQ_GIACATLUONG", None),
    (54, "Char_22", "TQ_DIEUTHUYEN", None),
    # League of Legends (4)
    (9,  "Char_23", "LOL_YASUO", None),
    (8,  "Char_24", "LOL_ZED", None),
    (7,  "Char_25", "LOL_AHRI", (0.50, 0.21, 0.44)),      # wide 9 tails -> center on face
    (10, "Char_26", "LOL_LEESIN", None),
    # Pokemon (3)
    (6,  "Char_30", "PKM_PIKACHU", (0.67, 0.34, 0.72)),   # tail extends far left -> center on face + ears
    (5,  "Char_31", "PKM_MEWTWO", (0.52, 0.23, 0.46)),    # tail curves left
    (17, "Char_32", "PKM_SNORLAX", (0.54, 0.28, 0.56)),   # wide round body
    # Dragon Ball (2)
    (11, "Char_33", "DBZ_GOKU_UI", (0.50, 0.17, 0.44)),   # spiky silver hair headroom
    (12, "Char_34", "DBZ_FAT_BUU", (0.55, 0.26, 0.54)),   # wide purple cape left
]


def strip_gemini_sparkle(im: Image.Image) -> Image.Image:
    """Erase the tiny 4-point Gemini sparkle watermark near the bottom-right corner."""
    rgba = im.convert("RGBA")
    w, h = rgba.size
    x0 = int(w * 0.87)
    y0 = int(h * 0.90)
    blank = Image.new("RGBA", (w - x0, h - y0), (0, 0, 0, 0))
    rgba.paste(blank, (x0, y0))
    return rgba


def trim_alpha(im: Image.Image, alpha_thresh: int = 18, pad_x: int = 10, pad_top: int = 10, pad_bottom: int = 0) -> Image.Image:
    alpha = im.getchannel("A")
    mask = alpha.point(lambda v: 255 if v > alpha_thresh else 0)
    bbox = mask.getbbox()
    if not bbox:
        return im
    x0 = max(0, bbox[0] - pad_x)
    y0 = max(0, bbox[1] - pad_top)
    x1 = min(im.width, bbox[2] + pad_x)
    y1 = min(im.height, bbox[3] + pad_bottom)
    return im.crop((x0, y0, x1, y1))


def make_portrait(trimmed: Image.Image, override: tuple[float, float, float] | None) -> Image.Image:
    w, h = trimmed.size
    if override is not None:
        cx_frac, cy_frac, size_frac = override
        cx = w * cx_frac
        cy = h * cy_frac
        box_size = max(w, h) * size_frac
    else:
        # Downsample alpha strip for ultra-fast pure-Python centroid of upper-body / head (top 5%..28%)
        small_w = 128
        small_h = max(16, int(round(h * (small_w / max(1, w)))))
        small_a = trimmed.getchannel("A").resize((small_w, small_h), Image.Resampling.BILINEAR)
        y_a = int(small_h * 0.05)
        y_b = max(y_a + 1, int(small_h * 0.28))
        px = small_a.load()
        xs: list[int] = []
        ys: list[int] = []
        for yy in range(y_a, y_b):
            for xx in range(small_w):
                if px[xx, yy] > 40:
                    xs.append(xx)
                    ys.append(yy)
        if len(xs) > 12:
            xs.sort()
            med_x = xs[len(xs) // 2]
            mean_y = sum(ys) / len(ys)
            cx = (med_x / small_w) * w
            cy = (mean_y / small_h) * h + h * 0.025
        else:
            cx = w * 0.5
            cy = h * 0.20
        box_size = h * 0.42

    half = box_size * 0.5
    pad = int(box_size)
    padded = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    padded.paste(trimmed, (pad, pad))

    left = int(round(pad + cx - half))
    top = int(round(pad + cy - half))
    right = int(round(pad + cx + half))
    bottom = int(round(pad + cy + half))

    crop = padded.crop((left, top, right, bottom))
    return crop.resize((384, 384), Image.Resampling.LANCZOS)


def main() -> None:
    sprite_thumbs: list[tuple[str, Image.Image]] = []
    portrait_thumbs: list[tuple[str, Image.Image]] = []

    for raw_idx, folder, char_id, override in CHARACTER_MAP:
        raw_path = next(RAW_DIR.glob(f"{raw_idx:02d}_*.png"))
        with Image.open(raw_path) as src:
            clean = strip_gemini_sparkle(src)
            trimmed = trim_alpha(clean, alpha_thresh=18, pad_x=10, pad_top=10, pad_bottom=0)

            target_h = 768
            target_w = max(1, int(round(trimmed.width * (target_h / trimmed.height))))
            sprite_out = trimmed.resize((target_w, target_h), Image.Resampling.LANCZOS)
            portrait_out = make_portrait(trimmed, override)

        char_dir = CHARS_OUT / folder
        char_dir.mkdir(parents=True, exist_ok=True)
        sprite_out.save(char_dir / "sprite.png", optimize=True)
        portrait_out.save(char_dir / "portrait.png", optimize=True)
        print(f"  OK {folder} ({char_id:14s}) <- #{raw_idx:02d}  sprite={sprite_out.size}  portrait={portrait_out.size}", flush=True)

        s_thumb = sprite_out.copy()
        s_thumb.thumbnail((200, 260), Image.Resampling.LANCZOS)
        sprite_thumbs.append((f"{folder} {char_id}", s_thumb))

        p_thumb = portrait_out.resize((192, 192), Image.Resampling.LANCZOS)
        portrait_thumbs.append((f"{folder} {char_id}", p_thumb))

    cols, rows = 5, 5
    cw, ch, lh = 220, 270, 26
    sheet_s = Image.new("RGB", (cols * cw, rows * (ch + lh)), (22, 27, 36))
    ds = ImageDraw.Draw(sheet_s)
    for i, (lbl, im) in enumerate(sprite_thumbs):
        r, c = divmod(i, cols)
        x0, y0 = c * cw, r * (ch + lh)
        ds.rectangle([x0 + 3, y0 + lh, x0 + cw - 3, y0 + lh + ch - 3], fill=(40, 48, 62))
        ds.line([x0 + 6, y0 + lh + ch - 8, x0 + cw - 6, y0 + lh + ch - 8], fill=(0, 200, 255), width=2)
        sheet_s.paste(im, (x0 + (cw - im.width) // 2, y0 + lh + ch - 8 - im.height), im)
        ds.text((x0 + 8, y0 + 6), lbl, fill=(255, 224, 110))
    out_s = SCRATCH_OUT / "verify_25_sprites.jpg"
    sheet_s.save(out_s, quality=90)
    print(f"Saved {out_s}", flush=True)

    cw2, ch2, lh2 = 204, 204, 26
    sheet_p = Image.new("RGB", (cols * cw2, rows * (ch2 + lh2)), (22, 27, 36))
    dp = ImageDraw.Draw(sheet_p)
    for i, (lbl, im) in enumerate(portrait_thumbs):
        r, c = divmod(i, cols)
        x0, y0 = c * cw2, r * (ch2 + lh2)
        dp.rectangle([x0 + 6, y0 + lh2, x0 + 6 + 192, y0 + lh2 + 192], fill=(54, 42, 68), outline=(140, 160, 190))
        sheet_p.paste(im, (x0 + 6, y0 + lh2), im)
        dp.text((x0 + 8, y0 + 6), lbl, fill=(255, 224, 110))
    out_p = SCRATCH_OUT / "verify_25_portraits.jpg"
    sheet_p.save(out_p, quality=90)
    print(f"Saved {out_p}", flush=True)


if __name__ == "__main__":
    main()
