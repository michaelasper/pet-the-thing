#!/usr/bin/env python3
"""Studio chroma-key alpha matting, spill decontamination, canonical framing,
and WebP optimization for Pet the Pokémon assets.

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

BODY_W, BODY_H = 1024, 630  # Exact 1517:935 ratio
ROOM_W, ROOM_H = 1517, 935


def matte_chroma(img: Image.Image, key: str, t_lo: float, t_hi: float) -> Image.Image:
    """Chroma-key matting with border-connected background mask, feathered fur alpha,
    and spill decontamination."""
    rgb = np.asarray(img.convert("RGB"), dtype=np.float32)
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]

    if key == "blue":
        dom = b - np.maximum(r, g)
        bg_thresh = 24.0
    elif key == "green":
        dom = g - np.maximum(r, b)
        bg_thresh = 16.0
    elif key == "magenta":
        dom = np.minimum(r, b) - g
        bg_thresh = 18.0
    else:
        raise ValueError(f"Unknown key: {key}")

    # Flood-fill definite background from image border PLUS any unmistakable high-chroma
    # interior gaps (e.g., between fingers on hand-open or under Charmander's tucked arms).
    bg_cand = dom > bg_thresh
    seed = np.zeros_like(bg_cand, dtype=bool)
    seed[0, :] = bg_cand[0, :]
    seed[-1, :] = bg_cand[-1, :]
    seed[:, 0] = bg_cand[:, 0]
    seed[:, -1] = bg_cand[:, -1]
    seed |= dom > 68.0
    bg_region = ndimage.binary_propagation(seed, mask=bg_cand)

    # Expand background search zone by 6px to include feathered fur/soft transition fringes
    edge_band = ndimage.binary_dilation(bg_region, iterations=6)

    # Compute smooth alpha only inside edge_band; deep interior stays 1.0
    soft_alpha = np.clip((t_hi - dom) / max(1.0, (t_hi - t_lo)), 0.0, 1.0)
    alpha = np.where(edge_band, soft_alpha, 1.0)
    # Zero out pure background far from subject
    pure_bg = ndimage.binary_erosion(bg_region, iterations=3)
    alpha = np.where(pure_bg, 0.0, alpha)

    # Remove tiny isolated specks in background using connected components on alpha > 0.15
    fg_mask = alpha > 0.15
    labeled, n_comp = ndimage.label(fg_mask)
    if n_comp > 1:
        sizes = ndimage.sum(fg_mask, labeled, range(1, n_comp + 1))
        main_label = int(np.argmax(sizes)) + 1
        keep = ndimage.binary_dilation(labeled == main_label, iterations=3)
        alpha = np.where(keep, alpha, 0.0)

    # Despill RGB on rim/semi-transparent pixels so zero chroma halo bleeds into fur edges
    rim = ndimage.binary_dilation(alpha < 0.98, iterations=3) & (alpha > 0.0)
    out = rgb.copy()
    if key == "blue":
        max_rg = np.maximum(out[:, :, 0], out[:, :, 1])
        excess = np.maximum(0.0, out[:, :, 2] - max_rg * 0.90)
        out[:, :, 2] = np.where(rim, out[:, :, 2] - excess, out[:, :, 2])
    elif key == "green":
        max_rb = np.maximum(out[:, :, 0], out[:, :, 2])
        excess = np.maximum(0.0, out[:, :, 1] - max_rb * 0.94)
        out[:, :, 1] = np.where(rim, out[:, :, 1] - excess, out[:, :, 1])
    elif key == "magenta":
        # Push excess R & B down toward G on rim when both exceed G
        excess = np.maximum(0.0, np.minimum(out[:, :, 0], out[:, :, 2]) - out[:, :, 1] * 0.96)
        out[:, :, 0] = np.where(rim, out[:, :, 0] - excess * 0.85, out[:, :, 0])
        out[:, :, 2] = np.where(rim, out[:, :, 2] - excess * 0.85, out[:, :, 2])

    # Color-bleed clean-up: for very low alpha fur tips (< 0.6), blend RGB toward nearby opaque fur
    opaque = alpha > 0.88
    if np.any(opaque):
        _, nearest_idx = ndimage.distance_transform_edt(~opaque, return_indices=True)
        nearest_rgb = out[nearest_idx[0], nearest_idx[1]]
        blend = np.clip((0.72 - alpha) / 0.72, 0.0, 1.0)[..., None]
        out = np.where((alpha > 0.0)[..., None], out * (1.0 - blend * 0.75) + nearest_rgb * (blend * 0.75), 0.0)

    rgba = np.dstack([np.clip(out, 0, 255), np.clip(alpha * 255.0, 0, 255)]).astype(np.uint8)
    return Image.fromarray(rgba, mode="RGBA")


def trim_and_place_body(
    rgba: Image.Image,
    target_left: float,
    target_right: float,
    target_cy: float = 0.50,
    max_height_frac: float = 0.54,
) -> tuple[Image.Image, dict]:
    """Place matted Pokémon body cleanly inside 1024×630 with >= 22% top/bottom margin
    so simultaneous sizeScale=1.14 and widthScale=1.40 never clip."""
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
    # Center horizontally inside [target_left, target_right]
    cx = 0.5 * (target_left + target_right) * BODY_W
    px = round(cx - nw * 0.5)
    py = round(target_cy * BODY_H - nh * 0.5)
    canvas.paste(resized, (px, py), resized)

    # Measure exact placed bounds in RoomUV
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
    """Tight-crop tail horizontally (u_tex 0..1 root-to-tip) and center vertically around v=0.5."""
    arr = np.asarray(rgba)
    ys, xs = np.where(arr[:, :, 3] > 18)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    crop = rgba.crop((x0, y0, x1, y1))

    # Preserve aspect ratio inside out_w x (out_h * 0.92), flush from left edge u=0.01 to right edge u=0.98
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
    """Align overhead hand cleanly so bottom sleeve cuff sits flush at the bottom edge."""
    arr = np.asarray(rgba)
    ys, xs = np.where(arr[:, :, 3] > 20)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0 = int(ys.min())
    y1 = arr.shape[0]  # Keep all the way down to bottom sleeve border
    crop = rgba.crop((x0, y0, x1, y1))

    cw, ch = crop.size
    scale = min((out_w * 0.88) / cw, (out_h * 0.94) / ch)
    nw, nh = max(1, round(cw * scale)), max(1, round(ch * scale))
    resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
    px = round((out_w - nw) * 0.5)
    py = out_h - nh  # Flush to bottom edge
    canvas.paste(resized, (px, py), resized)
    return canvas, {"topFrac": round(py / out_h, 4), "widthFrac": round(nw / out_w, 4)}


def make_swatch(body: Image.Image, u: float, v: float, box_frac: float = 0.20) -> Image.Image:
    """Create a rich 128×128 circular-ready coat texture crop from the matted body."""
    w, h = body.size
    side = round(min(w, h) * box_frac)
    cx, cy = round(u * w), round(v * h)
    x0 = max(0, min(w - side, cx - side // 2))
    y0 = max(0, min(h - side, cy - side // 2))
    crop = body.crop((x0, y0, x0 + side, y0 + side)).resize((128, 128), Image.Resampling.LANCZOS)
    # Composite over warm neutral base in case any tiny corner pixel is semi-transparent
    bg = Image.new("RGBA", (128, 128), (225, 212, 194, 255))
    bg.alpha_composite(crop)
    return bg.convert("RGB")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    metadata: dict[str, dict] = {}

    # 1. Room sunlit linen cushion (1517×935 exact cover crop)
    room_raw = Image.open(RAW_DIR / "room.png").convert("RGB")
    rw, rh = room_raw.size
    target_ratio = ROOM_W / ROOM_H
    cur_ratio = rw / rh
    if cur_ratio > target_ratio:
        new_w = round(rh * target_ratio)
        left = (rw - new_w) // 2
        room_crop = room_raw.crop((left, 0, left + new_w, rh))
    else:
        new_h = round(rw / target_ratio)
        top = (rh - new_h) // 2
        room_crop = room_raw.crop((0, top, rw, top + new_h))
    room = room_crop.resize((ROOM_W, ROOM_H), Image.Resampling.LANCZOS)
    room.save(OUT_DIR / "room.webp", "WEBP", quality=76, method=6)
    print("Saved room.webp")

    # 2. Hands (open & grip)
    hands = {}
    for hname in ("hand-open", "hand-grip"):
        raw = Image.open(RAW_DIR / f"{hname}.png")
        matted = matte_chroma(raw, "green", t_lo=10.0, t_hi=52.0)
        framed, hmeta = trim_hand(matted)
        framed.save(OUT_DIR / f"{hname}.webp", "WEBP", quality=88, method=6)
        hands[hname] = framed
        metadata[hname] = hmeta
        print(f"Saved {hname}.webp", hmeta)

    # 3. 6 Pokémon bodies, tails, and swatches
    # Placement targets leave room on the right for rear tails and >= 22% vertical padding
    species_cfg = [
        # (id, chroma_key, t_lo, t_hi, left, right, max_h, swatch_u, swatch_v, swatch_box, has_tail, tail_key)
        ("pikachu",    "blue",    14.0, 62.0, 0.14, 0.72, 0.54, 0.52, 0.50, 0.24, True,  "blue"),
        ("eevee",      "blue",    14.0, 62.0, 0.14, 0.71, 0.55, 0.43, 0.50, 0.25, True,  "blue"),
        ("bulbasaur",  "magenta", 10.0, 52.0, 0.20, 0.78, 0.55, 0.48, 0.50, 0.28, False, None),
        ("charmander", "blue",    14.0, 62.0, 0.14, 0.71, 0.50, 0.48, 0.50, 0.22, True,  "blue"),
        ("squirtle",   "magenta", 10.0, 52.0, 0.16, 0.72, 0.53, 0.53, 0.50, 0.26, True,  "magenta"),
        ("jigglypuff", "green",   10.0, 48.0, 0.25, 0.75, 0.54, 0.46, 0.50, 0.26, False, None),
    ]

    previews: list[tuple[str, Image.Image, Image.Image | None]] = []

    for pid, key, t_lo, t_hi, left, right, max_h, su, sv, sbox, has_tail, tkey in species_cfg:
        raw_body = Image.open(RAW_DIR / f"{pid}-body.png")
        matted_body = matte_chroma(raw_body, key, t_lo=t_lo, t_hi=t_hi)
        body, bmeta = trim_and_place_body(matted_body, left, right, target_cy=0.50, max_height_frac=max_h)
        body.save(OUT_DIR / f"{pid}-body.webp", "WEBP", quality=88, method=6)

        swatch = make_swatch(body, su, sv, sbox)
        swatch.save(OUT_DIR / f"{pid}-swatch.webp", "WEBP", quality=86, method=6)

        tail_img = None
        if has_tail and tkey:
            raw_tail = Image.open(RAW_DIR / f"{pid}-tail.png")
            matted_tail = matte_chroma(raw_tail, tkey, t_lo=t_lo, t_hi=t_hi)
            tail_img = trim_tail(matted_tail)
            tail_img.save(OUT_DIR / f"{pid}-tail.webp", "WEBP", quality=88, method=6)

        metadata[pid] = bmeta
        previews.append((pid, body, tail_img))
        print(f"Saved {pid} assets:", bmeta)

    # Save measured UV coordinates for registry grounding
    Path("/tmp/assets-meta.json").write_text(json.dumps(metadata, indent=2))

    # 4. Generate 3x2 visual verification contact sheet on top of room.webp
    cell_w, cell_h = 640, 395
    sheet = Image.new("RGB", (cell_w * 3, cell_h * 2), (251, 245, 236))
    room_small = room.resize((cell_w, cell_h), Image.Resampling.LANCZOS).convert("RGBA")
    hand_small = hands["hand-open"].resize((round(cell_w * 0.25), round(cell_w * 0.25 * 680 / 512)), Image.Resampling.LANCZOS)

    socket_preview = {
        "pikachu": (0.685, 0.50, 0.25),
        "eevee": (0.585, 0.505, 0.30),
        "charmander": (0.665, 0.50, 0.28),
        "squirtle": (0.655, 0.50, 0.24),
    }
    for idx, (pid, body, tail_img) in enumerate(previews):
        col = idx % 3
        row = idx // 3
        tile = room_small.copy()
        if tail_img is not None and pid in socket_preview:
            su, sv, sw = socket_preview[pid]
            tw = round(cell_w * sw)
            th = round(tw * 0.5)
            ts = tail_img.resize((tw, th), Image.Resampling.LANCZOS)
            tx = round(cell_w * su)
            ty = round(cell_h * sv - th * 0.5)
            tile.alpha_composite(ts, (tx, ty))
        bs = body.resize((cell_w, cell_h), Image.Resampling.LANCZOS)
        tile.alpha_composite(bs, (0, 0))
        if idx == 0:
            # Show hand resting on Pikachu
            tile.alpha_composite(hand_small, (round(cell_w * 0.34), round(cell_h * 0.38)))
        draw = ImageDraw.Draw(tile)
        draw.rectangle((10, 10, 140, 36), fill=(30, 22, 16, 175))
        draw.text((18, 16), pid.upper(), fill=(255, 250, 240, 255))
        sheet.paste(tile.convert("RGB"), (col * cell_w, row * cell_h))

    sheet.save(PREVIEW_PATH, "PNG")
    print(f"Saved preview contact sheet to {PREVIEW_PATH}")


if __name__ == "__main__":
    main()
