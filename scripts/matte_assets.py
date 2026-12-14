#!/usr/bin/env python3
"""Studio chroma-key alpha matting, spill decontamination, canonical framing,
pixel-exact feminine nail mask extraction, and WebP optimization for Pet the Pokémon.

Run via:
  uv run --with pillow --with numpy --with scipy python3 scripts/matte_assets.py
"""
from __future__ import annotations

import json
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

RAW_DIR = Path("/tmp/raw-assets")
OUT_DIR = Path("public/assets")
PREVIEW_PATH = Path("/tmp/assets-preview.png")
NAILS_PREVIEW_PATH = Path("/tmp/nails-and-scenes-preview.png")

BODY_W, BODY_H = 1024, 630  # Exact 1517:935 ratio
ROOM_W, ROOM_H = 1517, 935


def matte_chroma(img: Image.Image, key: str, t_lo: float, t_hi: float) -> Image.Image:
    """Chroma-key matting with border + interior high-chroma seeding, feathered fur alpha,
    and full rim color decontamination (eliminating pale/dark chroma halos)."""
    rgb = np.asarray(img.convert("RGB"), dtype=np.float32)
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]

    if key == "blue":
        dom = b - np.maximum(r, g)
        bg_thresh = 22.0
    elif key == "green":
        dom = g - np.maximum(r, b)
        bg_thresh = 16.0
    elif key == "magenta":
        dom = np.minimum(r, b) - g
        bg_thresh = 18.0
    else:
        raise ValueError(f"Unknown key: {key}")

    # Flood-fill definite background from border PLUS unmistakable high-chroma interior gaps
    bg_cand = dom > bg_thresh
    seed = np.zeros_like(bg_cand, dtype=bool)
    seed[0, :] = bg_cand[0, :]
    seed[-1, :] = bg_cand[-1, :]
    seed[:, 0] = bg_cand[:, 0]
    seed[:, -1] = bg_cand[:, -1]
    seed |= dom > 68.0
    bg_region = ndimage.binary_propagation(seed, mask=bg_cand)

    # Expand search band to cover anti-aliased edge and feathered fur tips
    edge_band = ndimage.binary_dilation(bg_region, iterations=6)

    soft_alpha = np.clip((t_hi - dom) / max(1.0, (t_hi - t_lo)), 0.0, 1.0)
    # Smooth S-curve to trim wispy hazy halo while keeping soft fur silhouette
    soft_alpha = np.clip((soft_alpha - 0.08) / 0.86, 0.0, 1.0)
    alpha = np.where(edge_band, soft_alpha, 1.0)
    pure_bg = ndimage.binary_erosion(bg_region, iterations=2)
    alpha = np.where(pure_bg, 0.0, alpha)

    # Keep only main connected component so isolated chroma dust disappears
    fg_mask = alpha > 0.15
    labeled, n_comp = ndimage.label(fg_mask)
    if n_comp > 1:
        sizes = ndimage.sum(fg_mask, labeled, range(1, n_comp + 1))
        main_label = int(np.argmax(sizes)) + 1
        keep = ndimage.binary_dilation(labeled == main_label, iterations=3)
        alpha = np.where(keep, alpha, 0.0)

    # Despill RGB on boundary pixels
    rim = ndimage.binary_dilation(alpha < 0.99, iterations=4) & (alpha > 0.0)
    out = rgb.copy()
    if key == "blue":
        max_rg = np.maximum(out[:, :, 0], out[:, :, 1])
        excess = np.maximum(0.0, out[:, :, 2] - max_rg * 0.88)
        out[:, :, 2] = np.where(rim, out[:, :, 2] - excess, out[:, :, 2])
    elif key == "green":
        max_rb = np.maximum(out[:, :, 0], out[:, :, 2])
        excess = np.maximum(0.0, out[:, :, 1] - max_rb * 0.93)
        out[:, :, 1] = np.where(rim, out[:, :, 1] - excess, out[:, :, 1])
    elif key == "magenta":
        excess = np.maximum(0.0, np.minimum(out[:, :, 0], out[:, :, 2]) - out[:, :, 1] * 0.94)
        out[:, :, 0] = np.where(rim, out[:, :, 0] - excess * 0.88, out[:, :, 0])
        out[:, :, 2] = np.where(rim, out[:, :, 2] - excess * 0.88, out[:, :, 2])

    # Crucial anti-halo step: pull clean interior foreground RGB 100% into outer semi-transparent
    # rim pixels so anti-aliasing against pure blue/green/magenta NEVER leaves a gray/dark halo!
    clean_core = ndimage.binary_erosion(alpha > 0.96, iterations=2)
    if not np.any(clean_core):
        clean_core = alpha > 0.92
    if np.any(clean_core):
        _, nearest_idx = ndimage.distance_transform_edt(~clean_core, return_indices=True)
        nearest_rgb = out[nearest_idx[0], nearest_idx[1]]
        # Full color replacement below alpha=0.82, smooth blend up to 0.98
        pull = np.clip((0.98 - alpha) / 0.20, 0.0, 1.0)[..., None]
        out = np.where(
            (alpha > 0.0)[..., None],
            out * (1.0 - pull) + nearest_rgb * pull,
            0.0,
        )

    rgba = np.dstack([np.clip(out, 0, 255), np.clip(alpha * 255.0, 0, 255)]).astype(np.uint8)
    return Image.fromarray(rgba, mode="RGBA")


def cover_crop_scene(raw_path: Path, out_path: Path, quality: int = 76) -> Image.Image:
    """Cover-crop a top-down scene photo to exact 1517×935 RoomUV dimensions."""
    raw = Image.open(raw_path).convert("RGB")
    rw, rh = raw.size
    target_ratio = ROOM_W / ROOM_H
    cur_ratio = rw / rh
    if cur_ratio > target_ratio:
        new_w = round(rh * target_ratio)
        left = (rw - new_w) // 2
        crop = raw.crop((left, 0, left + new_w, rh))
    else:
        new_h = round(rw / target_ratio)
        top = (rh - new_h) // 2
        crop = raw.crop((0, top, rw, top + new_h))
    scene = crop.resize((ROOM_W, ROOM_H), Image.Resampling.LANCZOS)
    scene.save(out_path, "WEBP", quality=quality, method=6)
    return scene


def trim_and_place_body(
    rgba: Image.Image,
    target_left: float,
    target_right: float,
    target_cy: float = 0.50,
    max_height_frac: float = 0.54,
) -> tuple[Image.Image, dict]:
    arr = np.asarray(rgba)
    ys, xs = np.where(arr[:, :, 3] > 20)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    crop = rgba.crop((x0, y0, x1, y1))

    cw, ch = crop.size
    desired_w = (target_right - target_left) * BODY_W
    max_h = max_height_frac * BODY_H
    scale = min(desired_w / cw, max_h / ch)
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (BODY_W, BODY_H), (0, 0, 0, 0))
    cx = 0.5 * (target_left + target_right) * BODY_W
    px = round(cx - nw * 0.5)
    py = round(target_cy * BODY_H - nh * 0.5)
    canvas.paste(resized, (px, py), resized)

    placed = np.asarray(canvas)
    pys, pxs = np.where(placed[:, :, 3] > 20)
    meta = {
        "uMin": round(float(pxs.min()) / BODY_W, 4),
        "uMax": round(float(pxs.max()) / BODY_W, 4),
        "vMin": round(float(pys.min()) / BODY_H, 4),
        "vMax": round(float(pys.max()) / BODY_H, 4),
        "uCenter": round(float(pxs.mean()) / BODY_W, 4),
        "vCenter": round(float(pys.mean()) / BODY_H, 4),
    }
    return canvas, meta


def trim_tail(rgba: Image.Image, out_w: int = 512, out_h: int = 256) -> Image.Image:
    arr = np.asarray(rgba)
    ys, xs = np.where(arr[:, :, 3] > 18)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    crop = rgba.crop((x0, y0, x1, y1))

    cw, ch = crop.size
    pad_x = 6
    avail_w = out_w - pad_x * 2
    avail_h = int(out_h * 0.92)
    scale = min(avail_w / cw, avail_h / ch)
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
    px = pad_x
    py = round((out_h - nh) * 0.5)
    canvas.paste(resized, (px, py), resized)
    return canvas


def trim_hand(rgba: Image.Image, out_w: int = 512, out_h: int = 680) -> tuple[Image.Image, dict]:
    arr = np.asarray(rgba)
    ys, xs = np.where(arr[:, :, 3] > 20)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0 = int(ys.min())
    y1 = arr.shape[0]
    crop = rgba.crop((x0, y0, x1, y1))

    cw, ch = crop.size
    scale = min((out_w * 0.88) / cw, (out_h * 0.94) / ch)
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
    px = round((out_w - nw) * 0.5)
    py = out_h - nh
    canvas.paste(resized, (px, py), resized)
    return canvas, {"topFrac": round(py / out_h, 4), "widthFrac": round(nw / out_w, 4)}


def extract_feminine_nail_mask(hand_rgba: Image.Image) -> Image.Image:
    """Extract a pixel-exact nail mask from the framed pearl-white manicured feminine hand.

    Output RGBA encoding:
      - R: primary nails alpha (thumb, index, middle, pinky)
      - G: accent nail alpha (ring finger, 4th from left)
      - B: glossy specular sheen intensity from the original pearl nail
      - A: combined smooth nail alpha (for clean premultiplied/alpha loading)
    """
    arr = np.asarray(hand_rgba, dtype=np.float32)
    h, w, _ = arr.shape
    r, g, b, a = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]

    # Nails only appear in upper hand region (well above the cream knit sleeve)
    y_grid = np.arange(h, dtype=np.float32)[:, None] / h
    upper_zone = (y_grid < 0.54) & (a > 80.0)

    # Pearl-white nails are bright and much less warm-saturated than surrounding skin
    min_c = np.minimum(np.minimum(r, g), b)
    max_c = np.maximum(np.maximum(r, g), b)
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    warmth = r - b

    # Soft whiteness score separating pearl nails from warm skin (skin has warmth > 32)
    nail_score = np.clip((min_c - 168.0) / 34.0, 0.0, 1.0) * np.clip((38.0 - warmth) / 18.0, 0.0, 1.0)
    nail_score = np.where(upper_zone, nail_score, 0.0)

    # Label connected nail components and keep the 5 largest fingernails
    binary = nail_score > 0.35
    binary = ndimage.binary_closing(binary, iterations=1)
    labeled, n_comp = ndimage.label(binary)
    comps: list[tuple[float, int, int]] = []  # (centroid_x, area, label)
    for lbl in range(1, n_comp + 1):
        mask = labeled == lbl
        area = int(mask.sum())
        if area < 35:
            continue
        _, xs = np.where(mask)
        comps.append((float(xs.mean()), area, lbl))

    # Keep top 5 by area, then sort left-to-right (0=thumb, 1=index, 2=middle, 3=ring, 4=pinky)
    comps.sort(key=lambda item: item[1], reverse=True)
    top5 = sorted(comps[:5], key=lambda item: item[0])
    print(f"  Detected {len(top5)} feminine nails (x-centers: {[round(c[0]) for c in top5]}, areas: {[c[1] for c in top5]})")

    primary_mask = np.zeros((h, w), dtype=np.float32)
    accent_mask = np.zeros((h, w), dtype=np.float32)

    for idx, (_, _, lbl) in enumerate(top5):
        comp_region = ndimage.binary_dilation(labeled == lbl, iterations=1)
        soft = np.where(comp_region, np.clip(nail_score * 1.35, 0.0, 1.0), 0.0)
        soft = ndimage.gaussian_filter(soft, sigma=0.75)
        soft = np.clip(soft * (a / 255.0), 0.0, 1.0)
        if idx == 3:  # Ring finger = chic Pokémon accent nail!
            accent_mask = np.maximum(accent_mask, soft)
        else:
            primary_mask = np.maximum(primary_mask, soft)

    combined = np.clip(np.maximum(primary_mask, accent_mask), 0.0, 1.0)
    # Specular highlight map from brightest glossy ridge on the original pearl nail
    spec = np.clip((luma - 218.0) / 36.0, 0.0, 1.0) * combined

    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[:, :, 0] = np.clip(primary_mask * 255.0, 0, 255).astype(np.uint8)
    out[:, :, 1] = np.clip(accent_mask * 255.0, 0, 255).astype(np.uint8)
    out[:, :, 2] = np.clip(spec * 255.0, 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(combined * 255.0, 0, 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGBA")


def apply_nail_polish_preview(
    hand: Image.Image,
    mask: Image.Image,
    primary_rgb: tuple[int, int, int],
    accent_rgb: tuple[int, int, int],
) -> Image.Image:
    """Preview helper matching runtime salon polish tinting."""
    h_arr = np.asarray(hand, dtype=np.float32)
    m_arr = np.asarray(mask, dtype=np.float32) / 255.0
    p_a = m_arr[:, :, 0:1]
    ac_a = m_arr[:, :, 1:2]
    spec = m_arr[:, :, 2:3]
    comb = np.clip(p_a + ac_a, 0.0, 1.0)

    # Preserve underlying nail shading/curvature via luminance factor
    base_luma = (0.299 * h_arr[:, :, 0:1] + 0.587 * h_arr[:, :, 1:2] + 0.114 * h_arr[:, :, 2:3]) / 235.0
    shade = np.clip(base_luma, 0.55, 1.12)

    p_col = np.array(primary_rgb, dtype=np.float32)[None, None, :] * shade
    ac_col = np.array(accent_rgb, dtype=np.float32)[None, None, :] * shade

    nail_rgb = np.where(ac_a > p_a, ac_col, p_col)
    # Add glossy gel topcoat white specular gleam
    nail_rgb = np.clip(nail_rgb + spec * 115.0, 0, 255)

    out = h_arr.copy()
    out[:, :, :3] = h_arr[:, :, :3] * (1.0 - comb * 0.92) + nail_rgb * (comb * 0.92)
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), mode="RGBA")


def make_swatch(body: Image.Image, u: float, v: float, box_frac: float = 0.20) -> Image.Image:
    w, h = body.size
    side = round(min(w, h) * box_frac)
    cx, cy = round(u * w), round(v * h)
    x0 = max(0, min(w - side, cx - side // 2))
    y0 = max(0, min(h - side, cy - side // 2))
    crop = body.crop((x0, y0, x0 + side, y0 + side)).resize((128, 128), Image.Resampling.LANCZOS)
    bg = Image.new("RGBA", (128, 128), (225, 212, 194, 255))
    bg.alpha_composite(crop)
    return bg.convert("RGB")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    metadata: dict[str, dict] = {}

    # 1. Three top-down scenes (1517×935)
    scenes = {}
    for sname, raw_file in [("room", "room.png"), ("couch", "couch.png"), ("grass", "grass.png")]:
        scenes[sname] = cover_crop_scene(RAW_DIR / raw_file, OUT_DIR / f"{sname}.webp", quality=76)
        print(f"Saved {sname}.webp")

    # 2. Classic + Dainty Feminine Hands (open & grip) + pixel-exact nail masks
    hands = {}
    nail_masks = {}
    for hname in ("hand-open", "hand-grip", "hand-feminine-open", "hand-feminine-grip"):
        raw = Image.open(RAW_DIR / f"{hname}.png")
        matted = matte_chroma(raw, "green", t_lo=10.0, t_hi=46.0)
        framed, hmeta = trim_hand(matted)
        framed.save(OUT_DIR / f"{hname}.webp", "WEBP", quality=88, method=6)
        hands[hname] = framed
        metadata[hname] = hmeta
        print(f"Saved {hname}.webp", hmeta)
        if hname.startswith("hand-feminine-"):
            nmask = extract_feminine_nail_mask(framed)
            nmask.save(OUT_DIR / f"{hname}-nails.webp", "WEBP", lossless=True, method=6)
            nail_masks[hname] = nmask
            print(f"Saved {hname}-nails.webp")

    # 3. 6 Pokémon bodies, tails, and swatches (with tightened anti-halo fur matting)
    species_cfg = [
        ("pikachu",    "blue",    10.0, 48.0, 0.14, 0.72, 0.54, 0.52, 0.50, 0.24, True,  "blue"),
        ("eevee",      "blue",    10.0, 48.0, 0.14, 0.71, 0.55, 0.43, 0.50, 0.25, True,  "blue"),
        ("bulbasaur",  "magenta",  9.0, 46.0, 0.20, 0.78, 0.55, 0.48, 0.50, 0.28, False, None),
        ("charmander", "blue",    10.0, 48.0, 0.14, 0.71, 0.50, 0.48, 0.50, 0.22, True,  "blue"),
        ("squirtle",   "magenta",  9.0, 46.0, 0.16, 0.72, 0.53, 0.53, 0.50, 0.26, True,  "magenta"),
        ("jigglypuff", "green",    9.0, 44.0, 0.25, 0.75, 0.54, 0.46, 0.50, 0.26, False, None),
    ]

    bodies = {}
    tails = {}
    for pid, key, t_lo, t_hi, left, right, max_h, su, sv, sbox, has_tail, tkey in species_cfg:
        raw_body = Image.open(RAW_DIR / f"{pid}-body.png")
        matted_body = matte_chroma(raw_body, key, t_lo=t_lo, t_hi=t_hi)
        body, bmeta = trim_and_place_body(matted_body, left, right, target_cy=0.50, max_height_frac=max_h)
        body.save(OUT_DIR / f"{pid}-body.webp", "WEBP", quality=88, method=6)
        bodies[pid] = body

        swatch = make_swatch(body, su, sv, sbox)
        swatch.save(OUT_DIR / f"{pid}-swatch.webp", "WEBP", quality=86, method=6)

        if has_tail and tkey:
            raw_tail = Image.open(RAW_DIR / f"{pid}-tail.png")
            matted_tail = matte_chroma(raw_tail, tkey, t_lo=t_lo, t_hi=t_hi)
            tail_img = trim_tail(matted_tail)
            tail_img.save(OUT_DIR / f"{pid}-tail.webp", "WEBP", quality=88, method=6)
            tails[pid] = tail_img

        metadata[pid] = bmeta
        print(f"Saved {pid} assets:", bmeta)

    Path("/tmp/assets-meta.json").write_text(json.dumps(metadata, indent=2))

    # 4. Visual verification sheet: scenes + feminine hands with Pokémon-matched salon nails!
    cell_w, cell_h = 640, 395
    sheet = Image.new("RGB", (cell_w * 2, cell_h * 2), (251, 245, 236))
    demos = [
        ("PIKACHU · COUCH · DAINTY NAILS", "couch", "pikachu", (244, 198, 36), (220, 58, 42)),
        ("BULBASAUR · GRASS · DAINTY NAILS", "grass", "bulbasaur", (91, 181, 159), (63, 140, 77)),
        ("JIGGLYPUFF · CUSHION · DAINTY NAILS", "room", "jigglypuff", (242, 165, 188), (103, 183, 173)),
        ("PIKACHU · GRASS · GRIP NAILS", "grass", "pikachu", (244, 198, 36), (220, 58, 42)),
    ]
    for idx, (label, sname, pid, pcol, acol) in enumerate(demos):
        tile = scenes[sname].resize((cell_w, cell_h), Image.Resampling.LANCZOS).convert("RGBA")
        if pid in tails:
            tw = round(cell_w * 0.25)
            th = round(tw * 0.5)
            ts = tails[pid].resize((tw, th), Image.Resampling.LANCZOS)
            tile.alpha_composite(ts, (round(cell_w * 0.68), round(cell_h * 0.50 - th * 0.5)))
        tile.alpha_composite(bodies[pid].resize((cell_w, cell_h), Image.Resampling.LANCZOS), (0, 0))
        hkey = "hand-feminine-grip" if idx == 3 else "hand-feminine-open"
        polished = apply_nail_polish_preview(hands[hkey], nail_masks[hkey], pcol, acol)
        hw = round(cell_w * 0.28)
        hh = round(hw * 680 / 512)
        tile.alpha_composite(polished.resize((hw, hh), Image.Resampling.LANCZOS), (round(cell_w * 0.34), round(cell_h * 0.36)))
        draw = ImageDraw.Draw(tile)
        draw.rectangle((10, 10, 310, 36), fill=(25, 18, 14, 185))
        draw.text((18, 16), label, fill=(255, 250, 240, 255))
        sheet.paste(tile.convert("RGB"), ((idx % 2) * cell_w, (idx // 2) * cell_h))

    sheet.save(NAILS_PREVIEW_PATH, "PNG")
    print(f"Saved nails & scenes preview to {NAILS_PREVIEW_PATH}")


if __name__ == "__main__":
    main()
