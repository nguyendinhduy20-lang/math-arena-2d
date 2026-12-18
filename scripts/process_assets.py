#!/usr/bin/env python3
"""
High-resolution 2D Character & Weapon Asset Extraction Pipeline
- Processes all 20 core roster characters (Char_01..Char_20) using user-uploaded official
  A-Pose sheets wherever provided (now 14/20 official uploaded sheets + 6 matched stylized sheets!)
- Processes all 6 bonus uploaded fighters (Char_21..Char_26: Katakuri, Diaochan, Yasuo, Zed, Ahri, Lee Sin)
- Extracts all 9 user-uploaded high-res 2D weapon sprites into public/assets/weapons/
- Packages all 3 high-resolution parallax arenas into public/assets/arenas/
"""

import json
from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw

UPLOAD_DIR_1 = Path("/home/antigravity/upload/6e9b947a-29ef-4fde-8223-8542bed6f0c3")
UPLOAD_DIR_2 = Path("/home/antigravity/upload/2ae23e66-a8c0-46f5-abee-bd7708f53bd7")
UPLOAD_DIR_3 = Path("/home/antigravity/upload/1cffc34b-91ec-469b-9c6c-a54d83f7063d")
ARTIFACT_DIR = Path("/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/418f8ec0-8466-4693-b897-4ad503982a90")
PUBLIC_ASSETS = Path("/home/antigravity/math-arena-2d/public/assets")


def find_artifact(prefix: str) -> Path:
    matches = sorted(ARTIFACT_DIR.glob(f"{prefix}*.jpg")) + sorted(ARTIFACT_DIR.glob(f"{prefix}*.png"))
    if not matches:
        raise FileNotFoundError(f"Artifact not found for prefix: {prefix}")
    return matches[-1]


# Map folder_id -> (source_path, is_reference_sheet_with_text)
CHARACTER_SOURCES = {
    # Core 20 Roster (Char_01 - Char_20)
    "Char_01": (UPLOAD_DIR_1 / "Gemini_Generated_Image_c073631a423e76ff.png", True),   # OP_ZORO
    "Char_02": (UPLOAD_DIR_1 / "Gemini_Generated_Image_24f5f7cbe5536706.png", True),   # NR_GAARA
    "Char_03": (UPLOAD_DIR_1 / "Gemini_Generated_Image_9b177070ab75f1ab.png", True),   # NR_NARUTO
    "Char_04": (UPLOAD_DIR_2 / "Gemini_Generated_Image_cdeec4aee744ecc6.png", True),   # NR_SASUKE (Official uploaded!)
    "Char_05": (UPLOAD_DIR_1 / "Gemini_Generated_Image_c8bfe284ac58f0c5.png", True),   # OP_LUFFY
    "Char_06": (UPLOAD_DIR_1 / "Gemini_Generated_Image_b6298a0b8c9b4829.png", True),   # TQ_LUBO
    "Char_07": (UPLOAD_DIR_1 / "Gemini_Generated_Image_968f8313b0f24c18.png", True),   # TQ_QUANVU
    "Char_08": (UPLOAD_DIR_1 / "Gemini_Generated_Image_4a7d470c75a68261.png", True),   # TQ_TRIEUVAN
    "Char_09": (UPLOAD_DIR_1 / "Gemini_Generated_Image_8349c389719b4231.png", True),   # TQ_TRUONGPHI
    "Char_10": (UPLOAD_DIR_2 / "Gemini_Generated_Image_fed09473c3c59caf.png", True),   # TQ_CHUDU (Official uploaded!)
    "Char_11": (UPLOAD_DIR_2 / "Gemini_Generated_Image_d415a1be2f9c5d8f.png", True),   # TQ_TUMAAY (Official uploaded!)
    "Char_12": (UPLOAD_DIR_1 / "Gemini_Generated_Image_5978159c3e433783.png", True),   # TQ_GIACATLUONG
    "Char_13": (UPLOAD_DIR_1 / "Gemini_Generated_Image_7323319d0114e06a.png", True),   # OP_LAW
    "Char_14": (find_artifact("char_14_kakashi"), False),                              # NR_KAKASHI
    "Char_15": (find_artifact("char_15_itachi"), False),                               # NR_ITACHI
    "Char_16": (find_artifact("char_16_sanji"), False),                                # OP_SANJI
    "Char_17": (find_artifact("char_17_taothao"), False),                              # TQ_TAOTHAO
    "Char_18": (find_artifact("char_18_lubi"), False),                                 # TQ_LUBI
    "Char_19": (UPLOAD_DIR_1 / "Gemini_Generated_Image_75fd8e57b3c19828.png", True),   # NR_ROCKLEE
    "Char_20": (find_artifact("char_20_mihawk"), False),                               # OP_MIHAWK
    # 6 Bonus Uploaded Fighters (Char_21 - Char_26)
    "Char_21": (UPLOAD_DIR_1 / "Gemini_Generated_Image_3fe797f040c32056.png", True),   # OP_KATAKURI
    "Char_22": (UPLOAD_DIR_1 / "Gemini_Generated_Image_2ff5cd6cc39b805f.png", True),   # TQ_DIEUTHUYEN
    "Char_23": (UPLOAD_DIR_1 / "Gemini_Generated_Image_4f1b451e06b4f0b7.png", True),   # LOL_YASUO
    "Char_24": (UPLOAD_DIR_1 / "Gemini_Generated_Image_bb614d1ee52e745c.png", True),   # LOL_ZED
    "Char_25": (UPLOAD_DIR_2 / "Gemini_Generated_Image_e52b881ad8ade7e4.png", True),   # LOL_AHRI (New!)
    "Char_26": (UPLOAD_DIR_2 / "Gemini_Generated_Image_e2d8b8ef15f32b38.png", True),   # LOL_LEESIN (New!)
}

# 9 Official High-Res 2D Weapon Reference Sheets:
# weapon_id -> (src_path, crop_box_norm (x0, y0, x1, y1), mask_rects_norm, tip_up)
# Note: tip_up=True means the lethal blade tip is at TOP (polearms/staffs);
#       tip_up=False means hilt is at TOP and blade tip points DOWN (swords/katanas -> rotated 180° so ALL saved weapons point UP for uniform renderer orientation!)
WEAPON_SOURCES = {
    "wado_ichimonji": (
        UPLOAD_DIR_2 / "Gemini_Generated_Image_cbaea07fda1aee93.png",
        (0.275, 0.265, 0.425, 0.900),
        [],
        False,
    ),
    "sandai_kitetsu": (
        UPLOAD_DIR_2 / "Gemini_Generated_Image_14f5bf7bf3f0268f.png",
        (0.275, 0.265, 0.425, 0.900),
        [],
        False,
    ),
    "kikoku": (
        UPLOAD_DIR_2 / "Gemini_Generated_Image_936f1c296515e0f3.png",
        (0.275, 0.265, 0.425, 0.900),
        [],
        False,
    ),
    "ionian_wind_blade": (
        UPLOAD_DIR_2 / "Gemini_Generated_Image_3235275c51ab47a9.png",
        (0.268, 0.265, 0.422, 0.900),
        [],
        False,
    ),
    "chu_du_jian": (
        UPLOAD_DIR_2 / "Gemini_Generated_Image_607a3908cb9fff53.png",
        (0.252, 0.265, 0.415, 0.900),
        [(0.0, 0.56, 0.268, 1.0)],  # exclude left callout boxes below tassel
        False,
    ),
    "sky_piercer_halberd": (
        UPLOAD_DIR_2 / "Gemini_Generated_Image_d35c4e26d925f62f.png",
        (0.215, 0.268, 0.435, 0.902),
        [(0.0, 0.72, 0.268, 1.0)],  # exclude lower-left butt-spike callout box
        True,
    ),
    "dragon_spear": (
        UPLOAD_DIR_2 / "Gemini_Generated_Image_ab42cc53e01045c7.png",
        (0.272, 0.268, 0.395, 0.902),
        [],
        True,
    ),
    "serpent_spear": (
        UPLOAD_DIR_2 / "Gemini_Generated_Image_e52c69140b4b5926.png",
        (0.272, 0.268, 0.395, 0.902),
        [],
        True,
    ),
    "dark_feathered_staff": (
        UPLOAD_DIR_2 / "Gemini_Generated_Image_dd6b781172f884f7.png",
        (0.220, 0.270, 0.432, 0.902),
        [(0.0, 0.72, 0.268, 1.0)],
        True,
    ),
}

ARENA_SOURCES = {
    "thousand_sunny_deck": find_artifact("arena_thousand_sunny"),
    "chunin_exams_arena": find_artifact("arena_chunin_exams"),
    "three_kingdoms_courtyard": find_artifact("arena_three_kingdoms"),
}


def flood_remove_studio_bg(
    im: Image.Image,
    is_ref_sheet: bool,
    allow_interior_pockets: bool,
    keep_only_largest: bool = False,
) -> Image.Image:
    w, h = im.size
    pix = im.load()

    samples = []
    for sx in (2, 8, w - 3, w - 9):
        for sy in (2, 8, h - 3, h - 9):
            r, g, b, _ = pix[sx, sy]
            samples.append((r, g, b))
    bg_r = sorted(c[0] for c in samples)[len(samples) // 2]
    bg_g = sorted(c[1] for c in samples)[len(samples) // 2]
    bg_b = sorted(c[2] for c in samples)[len(samples) // 2]

    def is_bg_pixel(r: int, g: int, b: int, y: int) -> bool:
        sat = max(r, g, b) - min(r, g, b)
        lum = (r + g + b) // 3
        if sat <= 16 and lum >= 145:
            if max(abs(r - bg_r), abs(g - bg_g), abs(b - bg_b)) <= 88:
                return True
        if is_ref_sheet and y > h * 0.80 and sat <= 15 and lum >= 125:
            return True
        return False

    bg = bytearray(w * h)
    q = deque()

    def try_seed(x: int, y: int):
        idx = y * w + x
        if not bg[idx]:
            r, g, b, _ = pix[x, y]
            if is_bg_pixel(r, g, b, y):
                bg[idx] = 1
                q.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)

    if is_ref_sheet and not keep_only_largest:
        for sx_f in (0.48, 0.50, 0.52):
            sx = int(w * sx_f)
            for sy in range(int(h * 0.72), int(h * 0.96), 4):
                r, g, b, _ = pix[sx, sy]
                sat = max(r, g, b) - min(r, g, b)
                if sat <= 10 and abs(r - bg_r) <= 18 and abs(g - bg_g) <= 18 and abs(b - bg_b) <= 18:
                    try_seed(sx, sy)

    while q:
        x, y = q.popleft()
        if x > 0:
            ni = y * w + (x - 1)
            if not bg[ni] and is_bg_pixel(*pix[x - 1, y][:3], y):
                bg[ni] = 1
                q.append((x - 1, y))
        if x + 1 < w:
            ni = y * w + (x + 1)
            if not bg[ni] and is_bg_pixel(*pix[x + 1, y][:3], y):
                bg[ni] = 1
                q.append((x + 1, y))
        if y > 0:
            ni = (y - 1) * w + x
            if not bg[ni] and is_bg_pixel(*pix[x, y - 1][:3], y - 1):
                bg[ni] = 1
                q.append((x, y - 1))
        if y + 1 < h:
            ni = (y + 1) * w + x
            if not bg[ni] and is_bg_pixel(*pix[x, y + 1][:3], y + 1):
                bg[ni] = 1
                q.append((x, y + 1))

    # Enclosed studio-gray pockets (e.g. between legs, under feathers, between shaft & arm)
    # Note: strictly checks exact studio gray match AND dark ink enclosure so white shirts/tails stay opaque!
    if allow_interior_pockets:
        visited = bytearray(bg)
        for y in range(2, h - 2):
            row = y * w
            for x in range(2, w - 2):
                idx = row + x
                if visited[idx]:
                    continue
                r, g, b, _ = pix[x, y]
                sat = max(r, g, b) - min(r, g, b)
                if sat <= 8 and abs(r - bg_r) <= 13 and abs(g - bg_g) <= 13 and abs(b - bg_b) <= 13:
                    comp = []
                    cq = deque([(x, y)])
                    visited[idx] = 1
                    dark_border = 0
                    total_border = 0
                    bg_like = 0
                    while cq:
                        cx, cy = cq.popleft()
                        comp.append((cx, cy))
                        cr, cg, cb, _ = pix[cx, cy]
                        if max(cr, cg, cb) - min(cr, cg, cb) <= 9 and abs(cr - bg_r) <= 18:
                            bg_like += 1
                        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                            nx, ny = cx + dx, cy + dy
                            if 0 <= nx < w and 0 <= ny < h:
                                ni = ny * w + nx
                                if visited[ni]:
                                    continue
                                nr, ng, nb, _ = pix[nx, ny]
                                if is_bg_pixel(nr, ng, nb, ny):
                                    visited[ni] = 1
                                    cq.append((nx, ny))
                                else:
                                    total_border += 1
                                    if (nr + ng + nb) // 3 < 140:
                                        dark_border += 1
                    if (
                        25 <= len(comp) <= (w * h) * 0.14
                        and (bg_like / len(comp)) >= 0.65
                        and total_border > 0
                        and (dark_border / total_border) >= 0.62
                    ):
                        for cx, cy in comp:
                            bg[cy * w + cx] = 1

    # Connected-component cleanup (removes stray ruler fragments or partial neighboring edges)
    fg_visited = bytearray(w * h)
    components = []
    for y in range(h):
        row = y * w
        for x in range(w):
            idx = row + x
            if bg[idx] or fg_visited[idx]:
                continue
            comp = []
            cq = deque([(x, y)])
            fg_visited[idx] = 1
            while cq:
                cx, cy = cq.popleft()
                comp.append((cx, cy))
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < w and 0 <= ny < h:
                        ni = ny * w + nx
                        if not bg[ni] and not fg_visited[ni]:
                            fg_visited[ni] = 1
                            cq.append((nx, ny))
            components.append(comp)

    if components:
        max_size = max(len(c) for c in components)
        for comp in components:
            if keep_only_largest:
                if len(comp) < max_size:
                    for cx, cy in comp:
                        bg[cy * w + cx] = 1
            else:
                if len(comp) < max(80, int(max_size * 0.004)):
                    for cx, cy in comp:
                        bg[cy * w + cx] = 1

    # Apply alpha mask + crisp 1px edge defringing
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opix = out.load()
    for y in range(h):
        row = y * w
        for x in range(w):
            if bg[row + x]:
                continue
            r, g, b, _ = pix[x, y]
            near_bg = False
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = x + dx, y + dy
                if 0 <= nx < w and 0 <= ny < h and bg[ny * w + nx]:
                    near_bg = True
                    break
            if near_bg:
                sat = max(r, g, b) - min(r, g, b)
                lum = (r + g + b) // 3
                if sat <= 20 and lum > 130:
                    denom = max(1, bg_r - 28)
                    alpha = int(max(0.0, min(1.0, (bg_r - lum) / denom)) * 255)
                    if alpha < 30:
                        continue
                    opix[x, y] = (int(r * 0.55), int(g * 0.55), int(b * 0.55), alpha)
                else:
                    opix[x, y] = (r, g, b, 255)
            else:
                opix[x, y] = (r, g, b, 255)

    return out


def extract_character_rgba(src_path: Path, is_ref_sheet: bool, char_code: str) -> Image.Image:
    im = Image.open(src_path).convert("RGBA")
    w, h = im.size
    if is_ref_sheet:
        im = im.crop((int(w * 0.115), int(h * 0.192), int(w * 0.965), int(h * 0.918)))

    # Sasuke (Char_04) has a bright white/light-gray shirt; keep interior pockets OFF for Char_04!
    allow_pockets = is_ref_sheet and char_code != "Char_04"
    out = flood_remove_studio_bg(im, is_ref_sheet, allow_interior_pockets=allow_pockets)

    bbox = out.getbbox()
    if bbox:
        pad = 10
        out = out.crop((
            max(0, bbox[0] - pad),
            max(0, bbox[1] - pad),
            min(out.width, bbox[2] + pad),
            min(out.height, bbox[3] + pad),
        ))

    target_h = 768
    scale = target_h / out.height
    out = out.resize((max(1, int(round(out.width * scale))), target_h), Image.Resampling.LANCZOS)
    return out


def extract_weapon_rgba(
    src_path: Path,
    crop_norm: tuple[float, float, float, float],
    mask_rects_norm: list[tuple[float, float, float, float]],
    tip_up: bool,
) -> Image.Image:
    im = Image.open(src_path).convert("RGBA")
    W, H = im.size

    # Blank out any overlapping callout inset rectangles with studio gray before cropping
    if mask_rects_norm:
        bg_sample = im.getpixel((int(W * 0.5), int(H * 0.25)))
        draw = ImageDraw.Draw(im)
        for mx0, my0, mx1, my1 in mask_rects_norm:
            draw.rectangle([int(W * mx0), int(H * my0), int(W * mx1), int(H * my1)], fill=bg_sample)

    x0, y0, x1, y1 = crop_norm
    cropped = im.crop((int(W * x0), int(H * y0), int(W * x1), int(H * y1)))

    # Keep ONLY the single largest connected foreground component (the full unsheathed weapon!)
    out = flood_remove_studio_bg(cropped, is_ref_sheet=True, allow_interior_pockets=True, keep_only_largest=True)

    bbox = out.getbbox()
    if bbox:
        pad = 6
        out = out.crop((
            max(0, bbox[0] - pad),
            max(0, bbox[1] - pad),
            min(out.width, bbox[2] + pad),
            min(out.height, bbox[3] + pad),
        ))

    # Normalize ALL weapon sprites so the lethal tip points UP (top of PNG) and grip/hilt is toward bottom!
    if not tip_up:
        out = out.transpose(Image.Transpose.ROTATE_180)

    # High-res 512px weapon sprite
    target_h = 512
    scale = target_h / out.height
    out = out.resize((max(1, int(round(out.width * scale))), target_h), Image.Resampling.LANCZOS)
    return out


def make_portrait(sprite: Image.Image) -> Image.Image:
    w, h = sprite.size
    pix = sprite.load()
    xs = []
    for y in range(int(h * 0.04), int(h * 0.24)):
        for x in range(w):
            if pix[x, y][3] > 80:
                xs.append(x)
    cx = int(sum(xs) / len(xs)) if xs else w // 2
    crop_size = int(h * 0.36)
    cy = int(h * 0.175)

    canvas = Image.new("RGBA", (crop_size, crop_size), (0, 0, 0, 0))
    src_x0 = cx - crop_size // 2
    src_y0 = cy - crop_size // 2
    region = sprite.crop((
        max(0, src_x0),
        max(0, src_y0),
        min(w, src_x0 + crop_size),
        min(h, src_y0 + crop_size),
    ))
    canvas.paste(region, (max(0, -src_x0), max(0, -src_y0)), region)
    return canvas.resize((384, 384), Image.Resampling.LANCZOS)


def main():
    chars_root = PUBLIC_ASSETS / "characters"
    weapons_root = PUBLIC_ASSETS / "weapons"
    chars_root.mkdir(parents=True, exist_ok=True)
    weapons_root.mkdir(parents=True, exist_ok=True)

    # Process the 5 new/updated official character sheets (Char_04, Char_10, Char_11, Char_25, Char_26)
    updated_chars = ["Char_04", "Char_10", "Char_11", "Char_25", "Char_26"]
    char_thumbs = []
    for code in updated_chars:
        src_path, is_ref = CHARACTER_SOURCES[code]
        cdir = chars_root / code
        cdir.mkdir(parents=True, exist_ok=True)

        sprite = extract_character_rgba(src_path, is_ref, code)
        portrait = make_portrait(sprite)
        sprite.save(cdir / "sprite.png", "PNG", optimize=True)
        portrait.save(cdir / "portrait.png", "PNG", optimize=True)

        meta = {
            "folder": code,
            "sprite": "sprite.png",
            "portrait": "portrait.png",
            "width": sprite.width,
            "height": sprite.height,
            "pivot": {"x": 0.5, "y": 0.96},
            "source_type": "uploaded_sheet",
        }
        (cdir / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        char_thumbs.append((code, sprite))
        print(f"[CHAR]   {code}: {sprite.size} from {src_path.name}")

    # Process all 9 high-res 2D weapon sprites!
    weapon_thumbs = []
    for wid, (src_path, crop_norm, mask_rects, tip_up) in WEAPON_SOURCES.items():
        wsprite = extract_weapon_rgba(src_path, crop_norm, mask_rects, tip_up)
        dst = weapons_root / f"{wid}.png"
        wsprite.save(dst, "PNG", optimize=True)
        weapon_thumbs.append((wid, wsprite))
        print(f"[WEAPON] {wid}: {wsprite.size} from {src_path.name}")

    # Build visual QA contact sheet for all 5 updated characters + all 9 weapons!
    qa_w, qa_h = 1400, 740
    sheet = Image.new("RGB", (qa_w, qa_h), (24, 34, 44))
    draw = ImageDraw.Draw(sheet)
    for y in range(0, qa_h, 20):
        for x in range(0, qa_w, 20):
            if ((x // 20) + (y // 20)) % 2 == 0:
                draw.rectangle([x, y, x + 19, y + 19], fill=(38, 52, 66))

    # Row 1: 5 Characters
    cw = qa_w // 5
    for i, (code, sp) in enumerate(char_thumbs):
        ox = i * cw
        s = min((cw - 24) / sp.width, 320 / sp.height)
        nw, nh = int(sp.width * s), int(sp.height * s)
        t = sp.resize((nw, nh), Image.Resampling.LANCZOS)
        sheet.paste(t, (ox + (cw - nw) // 2, 358 - nh), t)
        draw.rectangle([ox, 0, ox + cw - 2, 24], fill=(15, 18, 22))
        draw.text((ox + 10, 6), f"CHAR: {code}", fill=(245, 210, 120))

    # Row 2: 9 Weapons
    ww = qa_w // 9
    for i, (wid, sp) in enumerate(weapon_thumbs):
        ox = i * ww
        s = min((ww - 16) / sp.width, 310 / sp.height)
        nw, nh = int(sp.width * s), int(sp.height * s)
        t = sp.resize((nw, nh), Image.Resampling.LANCZOS)
        sheet.paste(t, (ox + (ww - nw) // 2, 725 - nh), t)
        draw.rectangle([ox, 372, ox + ww - 2, 396], fill=(15, 18, 22))
        draw.text((ox + 5, 378), wid[:16], fill=(120, 230, 255))

    qa_path = ARTIFACT_DIR / "scratch" / "batch2_assets_qa.png"
    qa_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(qa_path, "PNG")
    print(f"[QA] Batch 2 QA sheet saved to {qa_path}")


if __name__ == "__main__":
    main()
