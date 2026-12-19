#!/usr/bin/env python3
"""
Batch 4 Asset Extraction Pipeline:
- 4 Quadruped Pet Fighters (Char_35 .. Char_38) with crisp pure-white background removal
  and right-side head-centered portraits:
    Char_35: PET_GINGER_CAT  (Mèo Cam)
    Char_36: PET_BRITISH_CAT (Mèo Anh Quốc)
    Char_37: PET_NATIVE_DOG  (Chó Cỏ)
    Char_38: PET_SHIBA_INU   (Chó Shiba Inu)
- 2 New Vietnamese 16:9 Arenas (1600x900 JPG, corner watermark cleanly patched):
    vietnam_alley_street.jpg (Hẻm Khu Phố Việt Nam)
    saigon_yacht_deck.jpg    (Du Thuyền Quận 1 • Cầu Ba Son)
"""

import json
from collections import deque
from pathlib import Path
from PIL import Image, ImageDraw

UPLOAD_DIR_5 = Path("/home/antigravity/upload/d219816c-3506-450c-96ab-040eac2d930c")
ARTIFACT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/418f8ec0-8466-4693-b897-4ad503982a90"
)
PUBLIC_ASSETS = Path("/home/antigravity/math-arena-2d/public/assets")

PET_SPECS = {
    "Char_35": {
        "file": "Gemini_Generated_Image_b928301fd111401b.png",  # Mèo Cam
        "extra_seeds": [],
        "head_box": (0.64, 0.00, 1.00, 0.44),
    },
    "Char_36": {
        "file": "Gemini_Generated_Image_b6bb32a254623da9.png",  # Mèo Anh Quốc
        "extra_seeds": [],
        "head_box": (0.64, 0.00, 1.00, 0.44),
    },
    "Char_37": {
        "file": "Gemini_Generated_Image_c78383b3a9a40766.png",  # Chó Cỏ
        "extra_seeds": [],
        "head_box": (0.58, 0.00, 1.00, 0.42),
    },
    "Char_38": {
        "file": "Gemini_Generated_Image_5ce609f5f9d3c146.png",  # Chó Shiba Inu
        # Explicit seed inside the small enclosed white hole of Shiba's curled tail!
        "extra_seeds": [(0.283, 0.328)],
        "head_box": (0.58, 0.00, 1.00, 0.44),
    },
}

ARENA_SPECS = {
    "vietnam_alley_street": "Gemini_Generated_Image_11669a3ad1d13344.png",
    "saigon_yacht_deck": "Gemini_Generated_Image_ff05f0c902d2f125.png",
}


def extract_pet_rgba(src_path: Path, extra_seeds: list[tuple[float, float]]) -> Image.Image:
    im = Image.open(src_path).convert("RGBA")
    w, h = im.size
    pix = im.load()

    def is_white_bg(r: int, g: int, b: int) -> bool:
        sat = max(r, g, b) - min(r, g, b)
        lum = (r + g + b) // 3
        return sat <= 14 and lum >= 238

    bg = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def try_seed(x: int, y: int):
        if x < 0 or x >= w or y < 0 or y >= h:
            return
        idx = y * w + x
        if not bg[idx]:
            r, g, b, _ = pix[x, y]
            if is_white_bg(r, g, b):
                bg[idx] = 1
                q.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)

    for sx_f, sy_f in extra_seeds:
        sx, sy = int(w * sx_f), int(h * sy_f)
        for dy in range(-10, 11, 2):
            for dx in range(-10, 11, 2):
                try_seed(sx + dx, sy + dy)

    while q:
        x, y = q.popleft()
        if x > 0:
            ni = y * w + (x - 1)
            if not bg[ni] and is_white_bg(*pix[x - 1, y][:3]):
                bg[ni] = 1
                q.append((x - 1, y))
        if x + 1 < w:
            ni = y * w + (x + 1)
            if not bg[ni] and is_white_bg(*pix[x + 1, y][:3]):
                bg[ni] = 1
                q.append((x + 1, y))
        if y > 0:
            ni = (y - 1) * w + x
            if not bg[ni] and is_white_bg(*pix[x, y - 1][:3]):
                bg[ni] = 1
                q.append((x, y - 1))
        if y + 1 < h:
            ni = (y + 1) * w + x
            if not bg[ni] and is_white_bg(*pix[x, y + 1][:3]):
                bg[ni] = 1
                q.append((x, y + 1))

    # Keep only largest connected foreground component (the pet body!)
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
            if len(comp) < max_size:
                for cx, cy in comp:
                    bg[cy * w + cx] = 1

    # Apply alpha mask + soft 1px white-fringe cleanup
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
                if sat <= 18 and lum > 195:
                    alpha = int(max(0.0, min(1.0, (250 - lum) / 65.0)) * 255)
                    if alpha < 30:
                        continue
                    opix[x, y] = (int(r * 0.65), int(g * 0.65), int(b * 0.65), alpha)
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

    # Normalize max width to 768px so quadrupeds stay super crisp
    target_w = 768
    scale = target_w / out.width
    out = out.resize((target_w, max(1, int(round(out.height * scale)))), Image.Resampling.LANCZOS)
    return out


def make_pet_portrait(sprite: Image.Image, head_box: tuple[float, float, float, float]) -> Image.Image:
    w, h = sprite.size
    hx0, hy0, hx1, hy1 = head_box
    x0, y0, x1, y1 = int(w * hx0), int(h * hy0), int(w * hx1), int(h * hy1)
    head_region = sprite.crop((x0, y0, x1, y1))
    hb = head_region.getbbox()
    if hb:
        cx = x0 + (hb[0] + hb[2]) // 2
        cy = y0 + (hb[1] + hb[3]) // 2
        span = max(hb[2] - hb[0], hb[3] - hb[1])
        crop_size = int(span * 1.24)
    else:
        cx, cy = int(w * 0.8), int(h * 0.25)
        crop_size = int(h * 0.5)

    canvas = Image.new("RGBA", (crop_size, crop_size), (0, 0, 0, 0))
    sx0 = cx - crop_size // 2
    sy0 = cy - crop_size // 2
    region = sprite.crop((
        max(0, sx0),
        max(0, sy0),
        min(w, sx0 + crop_size),
        min(h, sy0 + crop_size),
    ))
    canvas.paste(region, (max(0, -sx0), max(0, -sy0)), region)
    return canvas.resize((384, 384), Image.Resampling.LANCZOS)


def process_arena(src_path: Path, out_path: Path) -> None:
    im = Image.open(src_path).convert("RGB")
    w, h = im.size
    # Cleanly remove tiny bottom-right sparkle watermark using adjacent floor patch with feathered mask
    pw, ph = int(w * 0.065), int(h * 0.11)
    dst_x, dst_y = w - pw, h - ph
    patch = im.crop((dst_x - pw, dst_y, dst_x, h))
    mask = Image.new("L", (pw, ph), 255)
    mpix = mask.load()
    fade = max(8, pw // 5)
    for y in range(ph):
        fy = min(1.0, y / fade)
        for x in range(pw):
            fx = min(1.0, x / fade)
            mpix[x, y] = int(255 * fx * fy)
    im.paste(patch, (dst_x, dst_y), mask)
    im = im.resize((1600, 900), Image.Resampling.LANCZOS)
    im.save(out_path, "JPEG", quality=92, optimize=True)
    print(f"[ARENA] {out_path.name}: {im.size} ({out_path.stat().st_size/1024:.1f} KB)")


def main():
    chars_root = PUBLIC_ASSETS / "characters"
    arenas_root = PUBLIC_ASSETS / "arenas"
    chars_root.mkdir(parents=True, exist_ok=True)
    arenas_root.mkdir(parents=True, exist_ok=True)

    extracted = []
    for code, spec in PET_SPECS.items():
        src_path = UPLOAD_DIR_5 / spec["file"]
        sprite = extract_pet_rgba(src_path, spec["extra_seeds"])
        portrait = make_pet_portrait(sprite, spec["head_box"])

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
            "source_type": "uploaded_quadruped_batch4",
        }
        (cdir / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        extracted.append((code, sprite, portrait))
        print(f"[PET] {code}: sprite={sprite.size}, portrait={portrait.size} <- {spec['file']}")

    for aid, fname in ARENA_SPECS.items():
        process_arena(UPLOAD_DIR_5 / fname, arenas_root / f"{aid}.jpg")

    # Visual QA contact sheet for all 4 quadrupeds + portraits over dark checkerboard
    cell_w, cell_h = 440, 380
    sheet = Image.new("RGB", (cell_w * 2, cell_h * 2), (24, 32, 42))
    draw = ImageDraw.Draw(sheet)
    for y in range(0, sheet.height, 20):
        for x in range(0, sheet.width, 20):
            if ((x // 20) + (y // 20)) % 2 == 0:
                draw.rectangle([x, y, x + 19, y + 19], fill=(38, 48, 62))

    for i, (code, sp, port) in enumerate(extracted):
        col, row = i % 2, i // 2
        ox, oy = col * cell_w, row * cell_h
        s = min((cell_w - 130) / sp.width, (cell_h - 65) / sp.height)
        nw, nh = int(sp.width * s), int(sp.height * s)
        sp_r = sp.resize((nw, nh), Image.Resampling.LANCZOS)
        sheet.paste(sp_r, (ox + 16, oy + cell_h - 18 - nh), sp_r)

        p_r = port.resize((104, 104), Image.Resampling.LANCZOS)
        draw.rectangle([ox + cell_w - 114, oy + 34, ox + cell_w - 8, oy + 140], fill=(22, 18, 15), outline=(215, 168, 72), width=2)
        sheet.paste(p_r, (ox + cell_w - 113, oy + 35), p_r)

        draw.rectangle([ox, oy, ox + cell_w - 2, oy + 26], fill=(14, 16, 22))
        draw.text((ox + 10, oy + 7), f"{code} ({sp.width}x{sp.height})", fill=(250, 215, 125))

    qa_path = ARTIFACT_DIR / "scratch" / "batch4_pets_qa.png"
    qa_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(qa_path, "PNG")
    print(f"[QA] Saved quadruped QA sheet -> {qa_path}")


if __name__ == "__main__":
    main()
