#!/usr/bin/env python3
"""
High-resolution 2D Character Asset Extraction Pipeline — Batch 3 (Char_27 .. Char_34)
Extracts 8 user-uploaded A-Pose Reference Sheets without touching existing Char_01..Char_26:
  Char_27: ORIG_DRAKE   (Skipper Drake)
  Char_28: ORIG_FREYA   (Freya)
  Char_29: ORIG_MOMO    (Momo)
  Char_30: PKM_PIKACHU  (Pikachu)
  Char_31: PKM_MEWTWO   (Mewtwo)
  Char_32: PKM_SNORLAX  (Snorlax)
  Char_33: DBZ_GOKU_UI  (Son Goku Ultra Instinct)
  Char_34: DBZ_FAT_BUU  (Ma Bư Mập / Fat Buu)
"""

import json
from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw

UPLOAD_DIR_4 = Path("/home/antigravity/upload/0b8808e5-deb7-4f31-94a5-c524ac86c8bb")
ARTIFACT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/418f8ec0-8466-4693-b897-4ad503982a90"
)
PUBLIC_ASSETS = Path("/home/antigravity/math-arena-2d/public/assets")

# folder -> dict with exact crop, masks, extra interior seed points (normalized to crop), keep_only_largest, portrait crop
BATCH3_SPECS = {
    "Char_27": {
        "file": "Gemini_Generated_Image_6b2d9adef9f5c492.png",  # ORIG_DRAKE (Skipper Drake)
        "crop": (0.104, 0.122, 0.915, 0.892),
        "masks": [
            (0.100, 0.120, 0.109, 0.900),  # left vertical ruler axis
            (0.110, 0.195, 0.285, 0.270),  # FRONT ORTHOGRAPHIC A-POSE text
            (0.678, 0.120, 0.960, 0.375),  # HEAD & CAP DETAILS box
        ],
        "extra_seeds": [(0.45, 0.95), (0.50, 0.95), (0.55, 0.95)],
        "keep_largest": True,
        "shadow_y": 0.92,
        "portrait": (0.195, 0.42),
    },
    "Char_28": {
        "file": "Gemini_Generated_Image_f2edf461a7b0aa52.png",  # ORIG_FREYA (Freya)
        "crop": (0.098, 0.125, 0.708, 0.920),
        "masks": [],
        "extra_seeds": [],
        "keep_largest": False,  # preserve floating Frost Orb & ice crystals
        "shadow_y": 0.94,
        "portrait": (0.155, 0.34),
    },
    "Char_29": {
        "file": "Gemini_Generated_Image_2d924c164019802f.png",  # ORIG_MOMO (Momo)
        "crop": (0.095, 0.138, 0.700, 0.917),
        "masks": [],
        "extra_seeds": [],
        "leg_seed": False,
        "keep_largest": True,
        "shadow_y": 0.92,
        "portrait": (0.175, 0.40),
    },
    "Char_30": {
        "file": "Gemini_Generated_Image_b45ff1e129d96976.png",  # PKM_PIKACHU (Pikachu)
        "crop": (0.110, 0.190, 0.745, 0.806),
        "masks": [
            (0.110, 0.305, 0.245, 0.365),  # HEIGHT: 0.4m text
            (0.688, 0.185, 0.760, 0.366),  # top-right head box & upper border of tail box
            (0.692, 0.495, 0.760, 0.820),  # lower border of tail box below tail
        ],
        "extra_seeds": [(0.46, 0.97), (0.54, 0.97)],
        "keep_largest": True,
        "shadow_y": 0.91,
        "portrait": (0.285, 0.58),
    },
    "Char_31": {
        "file": "Gemini_Generated_Image_215c80bf4ee46770.png",  # PKM_MEWTWO (Mewtwo)
        "crop": (0.098, 0.168, 0.694, 0.868),
        "masks": [
            (0.098, 0.185, 0.245, 0.245),  # HEIGHT: 2.0m text
        ],
        # Exact parchment pocket enclosed between Mewtwo's right shoulder/arm and curved tail!
        "extra_seeds": [(0.625, 0.455)],
        "leg_seed": False,
        "keep_largest": True,
        "shadow_y": 0.94,
        "portrait": (0.155, 0.36),
    },
    "Char_32": {
        "file": "Gemini_Generated_Image_e8e9940bc4c366b6.png",  # PKM_SNORLAX (Snorlax)
        "crop": (0.100, 0.252, 0.752, 0.800),
        "masks": [
            (0.100, 0.268, 0.260, 0.325),  # HEIGHT: 2.1m text
            (0.680, 0.245, 0.760, 0.355),  # top-right head box corner
        ],
        "extra_seeds": [],
        "keep_largest": True,
        "shadow_y": 0.94,
        "portrait": (0.245, 0.50),
    },
    "Char_33": {
        "file": "Gemini_Generated_Image_973bb47391dcfab0.png",  # DBZ_GOKU_UI (Son Goku UI)
        "crop": (0.102, 0.145, 0.690, 0.912),
        "masks": [
            (0.102, 0.165, 0.245, 0.225),  # HEIGHT: 1.75m text
        ],
        # Seed between legs and around arms/torso so outer painted UI aura strips cleanly up to dark ink lines
        "extra_seeds": [(0.50, 0.82), (0.32, 0.45), (0.68, 0.45), (0.34, 0.72), (0.66, 0.72)],
        "keep_largest": True,
        "shadow_y": 0.94,
        "portrait": (0.160, 0.36),
    },
    "Char_34": {
        "file": "Gemini_Generated_Image_bb978230c31d3bc5.png",  # DBZ_FAT_BUU (Ma Bư Mập)
        "crop": (0.098, 0.175, 0.694, 0.880),
        "masks": [
            (0.098, 0.200, 0.245, 0.260),  # HEIGHT: 1.85m text
        ],
        "extra_seeds": [],
        "keep_largest": True,
        "shadow_y": 0.93,
        "portrait": (0.195, 0.40),
    },
}


def extract_sheet_character(src_path: Path, spec: dict, char_code: str) -> Image.Image:
    im = Image.open(src_path).convert("RGBA")
    W, H = im.size

    bg_samples = []
    for sx, sy in ((0.02, 0.50), (0.02, 0.20), (0.50, 0.135), (0.98, 0.50)):
        r, g, b, _ = im.getpixel((int(W * sx), int(H * sy)))
        if r > 220 and g > 215 and b > 205:
            bg_samples.append((r, g, b))
    if not bg_samples:
        bg_samples = [(248, 245, 234)]
    bg_r = sorted(c[0] for c in bg_samples)[len(bg_samples) // 2]
    bg_g = sorted(c[1] for c in bg_samples)[len(bg_samples) // 2]
    bg_b = sorted(c[2] for c in bg_samples)[len(bg_samples) // 2]
    bg_fill = (bg_r, bg_g, bg_b, 255)

    if spec["masks"]:
        draw = ImageDraw.Draw(im)
        for mx0, my0, mx1, my1 in spec["masks"]:
            draw.rectangle([int(W * mx0), int(H * my0), int(W * mx1), int(H * my1)], fill=bg_fill)

    x0, y0, x1, y1 = spec["crop"]
    cropped = im.crop((int(W * x0), int(H * y0), int(W * x1), int(H * y1)))
    w, h = cropped.size
    pix = cropped.load()
    shadow_y = spec["shadow_y"]

    def is_bg_pixel(r: int, g: int, b: int, y: int) -> bool:
        sat = max(r, g, b) - min(r, g, b)
        lum = (r + g + b) // 3
        # Warm cream/parchment & faint measurement gridlines
        if sat <= 24 and lum >= 168 and (r - b) >= -6:
            if max(abs(r - bg_r), abs(g - bg_g), abs(b - bg_b)) <= 78:
                return True
        # Soft ground shadow oval beneath shoes/paws
        if y >= h * shadow_y and sat <= 32 and lum >= 125 and (r - b) >= -6:
            return True
        # Goku UI (Char_33): flood-fill removes the translucent painted sky-blue/white outer aura
        # right up to his crisp dark ink outline (hair/skin/gi/boots stay 100% protected inside ink lines!)
        if char_code == "Char_33":
            if lum >= 170 and b >= r - 2 and (b - r) <= 85 and min(r, g) >= 125:
                return True
        return False

    bg = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def try_seed(x: int, y: int):
        if x < 0 or x >= w or y < 0 or y >= h:
            return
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

    # Seed between legs cleanly when enabled (never crosses dark outlines)
    if spec.get("leg_seed", True):
        for sx_f in (0.47, 0.50, 0.53):
            sx = int(w * sx_f)
            for sy in range(int(h * 0.76), int(h * 0.99), 4):
                r, g, b, _ = pix[sx, sy]
                if max(abs(r - bg_r), abs(g - bg_g), abs(b - bg_b)) <= 22:
                    try_seed(sx, sy)

    # Explicit per-character interior parchment seeds (e.g., Mewtwo tail loop)
    for sx_f, sy_f in spec["extra_seeds"]:
        sx, sy = int(w * sx_f), int(h * sy_f)
        for dy in (-4, 0, 4):
            for dx in (-4, 0, 4):
                try_seed(sx + dx, sy + dy)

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

    # Connected-component cleanup (removes stray ruler ticks / detached specks)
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
            if spec["keep_largest"]:
                if len(comp) < max_size:
                    for cx, cy in comp:
                        bg[cy * w + cx] = 1
            else:
                if len(comp) < max(180, int(max_size * 0.002)):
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
                if sat <= 24 and lum > 155 and (r - b) >= -4:
                    denom = max(1, bg_r - 35)
                    alpha = int(max(0.0, min(1.0, (bg_r - lum) / denom)) * 255)
                    if alpha < 35:
                        continue
                    opix[x, y] = (int(r * 0.6), int(g * 0.6), int(b * 0.6), alpha)
                elif char_code == "Char_33" and lum > 170 and b > r + 4:
                    continue
                else:
                    opix[x, y] = (r, g, b, 255)
            else:
                opix[x, y] = (r, g, b, 255)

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


def make_portrait(sprite: Image.Image, cy_ratio: float, crop_ratio: float) -> Image.Image:
    w, h = sprite.size
    pix = sprite.load()
    xs = []
    y_start = int(h * max(0.02, cy_ratio - crop_ratio * 0.35))
    y_end = int(h * min(0.55, cy_ratio + crop_ratio * 0.25))
    for y in range(y_start, y_end):
        for x in range(w):
            if pix[x, y][3] > 80:
                xs.append(x)
    cx = int(sum(xs) / len(xs)) if xs else w // 2
    crop_size = int(h * crop_ratio)
    cy = int(h * cy_ratio)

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
    chars_root.mkdir(parents=True, exist_ok=True)

    extracted = []
    for code, spec in BATCH3_SPECS.items():
        src_path = UPLOAD_DIR_4 / spec["file"]
        if not src_path.exists():
            raise FileNotFoundError(f"Missing upload: {src_path}")

        sprite = extract_sheet_character(src_path, spec, code)
        cy_r, crop_r = spec["portrait"]
        portrait = make_portrait(sprite, cy_r, crop_r)

        cdir = chars_root / code
        cdir.mkdir(parents=True, exist_ok=True)
        sprite.save(cdir / "sprite.png", "PNG", optimize=True)
        portrait.save(cdir / "portrait.png", "PNG", optimize=True)

        meta = {
            "folder": code,
            "sprite": "sprite.png",
            "portrait": "portrait.png",
            "width": sprite.width,
            "height": sprite.height,
            "pivot": {"x": 0.5, "y": 0.96},
            "source_type": "uploaded_sheet_batch3",
        }
        (cdir / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        extracted.append((code, sprite, portrait))
        print(f"[BATCH3] {code}: sprite={sprite.size}, portrait={portrait.size}")

    cell_w, cell_h = 380, 460
    sheet = Image.new("RGB", (cell_w * 4, cell_h * 2), (24, 32, 42))
    draw = ImageDraw.Draw(sheet)
    for y in range(0, sheet.height, 20):
        for x in range(0, sheet.width, 20):
            if ((x // 20) + (y // 20)) % 2 == 0:
                draw.rectangle([x, y, x + 19, y + 19], fill=(38, 48, 62))

    for i, (code, sp, port) in enumerate(extracted):
        col = i % 4
        row = i // 4
        ox, oy = col * cell_w, row * cell_h
        s = min((cell_w - 30) / sp.width, (cell_h - 60) / sp.height)
        nw, nh = int(sp.width * s), int(sp.height * s)
        sp_r = sp.resize((nw, nh), Image.Resampling.LANCZOS)
        sheet.paste(sp_r, (ox + (cell_w - nw) // 2, oy + cell_h - 14 - nh), sp_r)

        p_r = port.resize((96, 96), Image.Resampling.LANCZOS)
        draw.rectangle([ox + cell_w - 104, oy + 32, ox + cell_w - 6, oy + 130], fill=(22, 18, 15), outline=(215, 168, 72), width=2)
        sheet.paste(p_r, (ox + cell_w - 103, oy + 33), p_r)

        draw.rectangle([ox, oy, ox + cell_w - 2, oy + 26], fill=(14, 16, 22))
        draw.text((ox + 10, oy + 7), f"{code} ({sp.width}x{sp.height})", fill=(250, 215, 125))

    qa_path = ARTIFACT_DIR / "scratch" / "batch3_qa.png"
    qa_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(qa_path, "PNG")
    print(f"[QA] Saved refined visual contact sheet -> {qa_path}")


if __name__ == "__main__":
    main()
