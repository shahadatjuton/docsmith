"""Image tools: convert between formats, compress (keeping the resolution), resize / rotate / flip."""
from __future__ import annotations

import io
import shutil
from pathlib import Path

from PIL import Image, ImageOps

from . import HEIF_SUPPORT, IMAGE_TOOL_INPUT, tool
from ..utils import ToolError, hex_to_rgb, single_or_zip, stem, to_bool, to_float

# output key -> (Pillow format, extension, supports transparency, lossy)
FORMATS = {
    "jpg": ("JPEG", ".jpg", False, True),
    "png": ("PNG", ".png", True, False),
    "webp": ("WEBP", ".webp", True, True),
    "avif": ("AVIF", ".avif", True, True),
    "gif": ("GIF", ".gif", True, False),
    "bmp": ("BMP", ".bmp", False, False),
    "tiff": ("TIFF", ".tiff", True, False),
    "ico": ("ICO", ".ico", True, False),
    "heic": ("HEIF", ".heic", True, True),
    "pdf": ("PDF", ".pdf", False, True),
}
EXT_TO_KEY = {".jpg": "jpg", ".jpeg": "jpg", ".jfif": "jpg", ".png": "png", ".webp": "webp", ".avif": "avif",
              ".gif": "gif", ".bmp": "bmp", ".tif": "tiff", ".tiff": "tiff", ".ico": "ico",
              ".heic": "heic", ".heif": "heic"}

MAX_PIXELS = 120_000_000  # ~11000 x 11000; protects the server from decompression bombs


def open_image(path: Path) -> Image.Image:
    if path.suffix.lower() in {".heic", ".heif"} and not HEIF_SUPPORT:
        raise ToolError("HEIC images aren't supported on this server (pillow-heif is not installed).")
    try:
        im = Image.open(path)
        im.load()
    except Exception as exc:  # noqa: BLE001
        raise ToolError(f"'{path.name}' is not a valid or supported image.") from exc
    if im.width * im.height > MAX_PIXELS:
        raise ToolError(f"'{path.name}' is too large ({im.width}×{im.height} pixels).")
    return ImageOps.exif_transpose(im)  # bake the camera rotation into the pixels


def _flatten(im: Image.Image, background: str | None) -> Image.Image:
    """Remove transparency for formats that can't store it, painting it with the background colour."""
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGB", rgba.size, tuple(int(c * 255) for c in hex_to_rgb(background, (1, 1, 1))))
        bg.paste(rgba, mask=rgba.getchannel("A"))
        return bg
    return im.convert("RGB")


def encode(im: Image.Image, key: str, *, quality: int = 85, background: str | None = "#ffffff",
           keep_metadata: bool = False, source: Image.Image | None = None, png_colors: int = 0) -> bytes:
    """Encode an image to bytes in the given output format."""
    if key not in FORMATS:
        raise ToolError(f"Unknown image format '{key}'.")
    fmt, _ext, alpha, _lossy = FORMATS[key]
    if key == "heic" and not HEIF_SUPPORT:
        raise ToolError("Saving as HEIC isn't supported on this server.")
    info = (source or im).info
    params: dict = {}
    if info.get("icc_profile"):
        params["icc_profile"] = info["icc_profile"]  # keep colours accurate
    if keep_metadata and info.get("exif") and key in {"jpg", "webp", "png", "avif", "heic", "tiff"}:
        params["exif"] = info["exif"]

    if not alpha:
        im = _flatten(im, background)
    elif im.mode not in ("RGB", "RGBA", "L", "LA", "P"):
        im = im.convert("RGBA" if "A" in im.getbands() else "RGB")

    if key == "jpg":
        params.update(quality=quality, optimize=True, progressive=True, subsampling=0 if quality >= 90 else 2)
    elif key == "webp":
        params.update(quality=quality, method=6)
    elif key == "avif":
        params.update(quality=quality, speed=6)
    elif key == "heic":
        params.update(quality=quality)
    elif key == "png":
        if png_colors:
            # Lossy PNG (like TinyPNG): reduce to a palette, which typically shrinks files 50-80%.
            src = im.convert("RGBA")
            im = src.quantize(colors=png_colors, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG)
        params.update(optimize=True)
    elif key == "gif":
        im = im.convert("RGBA").quantize(colors=256, method=Image.Quantize.FASTOCTREE) if im.mode != "P" else im
        params.update(optimize=True)
    elif key == "tiff":
        params.update(compression="tiff_lzw")
    elif key == "ico":
        side = min(256, max(im.width, im.height))
        params = {"sizes": [s for s in [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)] if s[0] <= side] or [(side, side)]}
    elif key == "pdf":
        params = {"resolution": 96.0, "quality": quality}

    buf = io.BytesIO()
    im.save(buf, fmt, **params)
    return buf.getvalue()


def _out_name(workdir: Path, src: Path, key: str, suffix: str = "") -> Path:
    out = workdir / f"{stem(src)}{suffix}{FORMATS[key][1]}"
    i = 1
    while out.exists():
        out = workdir / f"{stem(src)}{suffix}-{i}{FORMATS[key][1]}"
        i += 1
    return out


def _source_key(path: Path) -> str:
    return EXT_TO_KEY.get(path.suffix.lower(), "png")


# --------------------------------------------------------------------------- convert


@tool("image_convert", accept=IMAGE_TOOL_INPUT, max_files=50)
def image_convert(files, opts, workdir: Path) -> Path:
    key = opts.get("format", "jpg").lower()
    if key not in FORMATS:
        raise ToolError(f"Unknown output format '{key}'.")
    quality = int(to_float(opts.get("quality"), 92, 1, 100))
    background = opts.get("background") or "#ffffff"
    keep_meta = to_bool(opts.get("keep_metadata"))
    outputs = []
    for f in files:
        im = open_image(f)
        data = encode(im, key, quality=quality, background=background, keep_metadata=keep_meta, source=im)
        out = _out_name(workdir, f, key)
        out.write_bytes(data)
        outputs.append(out)
    return single_or_zip(outputs, workdir, f"converted_{key}.zip")


# --------------------------------------------------------------------------- compress


def _fit_target(im: Image.Image, key: str, target: int, allow_resize: bool, **kw) -> bytes:
    """Highest quality (then, if allowed, largest size) that fits in `target` bytes."""
    lossy = FORMATS[key][3]
    work = im
    for _ in range(12):
        if lossy:
            lo, hi, best = 10, 95, None
            while lo <= hi:  # binary search on quality
                q = (lo + hi) // 2
                data = encode(work, key, quality=q, **kw)
                if len(data) <= target:
                    best, lo = data, q + 1
                else:
                    hi = q - 1
            if best is not None:
                return best
        else:
            for colors in (0, 256, 128, 64):
                data = encode(work, key, png_colors=colors if key == "png" else 0, **kw)
                if len(data) <= target:
                    return data
        if not allow_resize or min(work.size) < 64:
            break
        work = work.resize((max(1, int(work.width * 0.85)), max(1, int(work.height * 0.85))), Image.Resampling.LANCZOS)
    raise ToolError(
        "Couldn't reach that size while keeping the image usable. Try a larger target size,"
        " allow resizing, or choose WebP/AVIF output."
    )


@tool("image_compress", accept=IMAGE_TOOL_INPUT, max_files=50)
def image_compress(files, opts, workdir: Path) -> Path:
    mode = opts.get("mode", "quality")
    quality = int(to_float(opts.get("quality"), 80, 10, 100))
    target_kb = to_float(opts.get("target_kb"), 0, 0)
    out_fmt = opts.get("format", "same").lower()
    max_side = int(to_float(opts.get("max_side"), 0, 0, 20000))
    keep_meta = to_bool(opts.get("keep_metadata"))
    lossy_png = to_bool(opts.get("lossy_png", "true"))
    if mode == "target" and target_kb <= 0:
        raise ToolError("Enter the target size in KB.")

    outputs = []
    for f in files:
        im = open_image(f)
        key = _source_key(f) if out_fmt == "same" else out_fmt
        if key in {"bmp", "ico", "tiff", "pdf"} and out_fmt == "same":
            key = "png" if im.mode in ("RGBA", "LA", "P") else "jpg"  # those formats don't compress well
        if key not in FORMATS:
            raise ToolError(f"Unknown output format '{key}'.")
        work = im
        if max_side and max(im.size) > max_side:  # optional; by default the resolution is kept
            work = im.copy()
            work.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        kw = {"keep_metadata": keep_meta, "source": im}

        if mode == "target":
            data = _fit_target(work, key, int(target_kb * 1024), to_bool(opts.get("allow_resize")), **kw)
        else:
            data = encode(work, key, quality=quality,
                          png_colors=256 if (key == "png" and lossy_png) else 0, **kw)

        out = _out_name(workdir, f, key, "_compressed")
        same_file = out_fmt == "same" and work is im
        if same_file and len(data) >= f.stat().st_size:
            shutil.copy(f, out.with_suffix(f.suffix.lower()))  # never return a bigger file
            out = out.with_suffix(f.suffix.lower())
        else:
            out.write_bytes(data)
        outputs.append(out)
    return single_or_zip(outputs, workdir, "compressed_images.zip")


# --------------------------------------------------------------------------- resize / rotate / flip


@tool("image_resize", accept=IMAGE_TOOL_INPUT, max_files=50)
def image_resize(files, opts, workdir: Path) -> Path:
    mode = opts.get("mode", "percent")
    percent = to_float(opts.get("percent"), 50, 1, 1000)
    width = int(to_float(opts.get("width"), 0, 0, 20000))
    height = int(to_float(opts.get("height"), 0, 0, 20000))
    keep_ratio = to_bool(opts.get("keep_ratio", "true"))
    rotate = int(to_float(opts.get("rotate"), 0))
    flip = opts.get("flip", "none")
    out_fmt = opts.get("format", "same").lower()
    quality = int(to_float(opts.get("quality"), 92, 10, 100))
    if mode == "dimensions" and not (width or height):
        raise ToolError("Enter a width and/or a height in pixels.")

    outputs = []
    for f in files:
        im = open_image(f)
        w, h = im.size
        if mode == "percent":
            nw, nh = round(w * percent / 100), round(h * percent / 100)
        elif mode == "dimensions":
            if keep_ratio:
                scale = min(width / w if width else float("inf"), height / h if height else float("inf"))
                nw, nh = round(w * scale), round(h * scale)
            else:
                nw, nh = width or w, height or h
        else:  # rotate / flip only
            nw, nh = w, h
        if nw * nh > MAX_PIXELS:
            raise ToolError("The resulting image would be too large.")
        if (nw, nh) != (w, h):
            im = im.resize((max(1, nw), max(1, nh)), Image.Resampling.LANCZOS)
        if rotate % 360:
            im = im.rotate(-rotate, expand=True)  # clockwise
        if flip in ("horizontal", "both"):
            im = ImageOps.mirror(im)
        if flip in ("vertical", "both"):
            im = ImageOps.flip(im)
        key = _source_key(f) if out_fmt == "same" else out_fmt
        out = _out_name(workdir, f, key, f"_{im.width}x{im.height}")
        out.write_bytes(encode(im, key, quality=quality, background=opts.get("background") or "#ffffff"))
        outputs.append(out)
    return single_or_zip(outputs, workdir, "resized_images.zip")


# --------------------------------------------------------------------------- crop


RATIOS = {"1:1": 1, "4:3": 4 / 3, "3:4": 3 / 4, "16:9": 16 / 9, "9:16": 9 / 16, "3:2": 3 / 2, "2:3": 2 / 3,
          "4:5": 4 / 5, "a4": 210 / 297, "a4-landscape": 297 / 210}


def _trim_box(im: Image.Image, tolerance: int = 12) -> tuple[int, int, int, int] | None:
    """Bounding box of everything that isn't the plain border colour (taken from the corners)."""
    from PIL import ImageChops

    rgb = im.convert("RGB")
    corner = rgb.getpixel((0, 0))
    diff = ImageChops.difference(rgb, Image.new("RGB", rgb.size, corner)).convert("L")
    return diff.point(lambda v: 255 if v > tolerance else 0).getbbox()


@tool("image_crop", accept=IMAGE_TOOL_INPUT, max_files=50)
def image_crop(files, opts, workdir: Path) -> Path:
    mode = opts.get("mode", "ratio")
    anchor = opts.get("anchor", "center")
    margins = [int(to_float(opts.get(k), 0, 0, 20000)) for k in ("top", "right", "bottom", "left")]
    outputs = []
    for f in files:
        im = open_image(f)
        w, h = im.size
        if mode == "trim":
            box = _trim_box(im)
            if not box:
                raise ToolError(f"'{f.name}' is a single colour, so there's nothing to keep.")
        elif mode == "margins":
            t, r, b, l = margins
            if l + r >= w or t + b >= h:
                raise ToolError(f"The margins are larger than '{f.name}' ({w}×{h} px).")
            box = (l, t, w - r, h - b)
        else:
            ratio = RATIOS.get(opts.get("ratio", "1:1"))
            if not ratio:
                raise ToolError("Unknown aspect ratio.")
            if w / h > ratio:  # too wide: cut the sides
                nw, nh = round(h * ratio), h
            else:
                nw, nh = w, round(w / ratio)
            x = {"left": 0, "right": w - nw}.get(anchor, (w - nw) // 2) if nw < w else 0
            y = {"top": 0, "bottom": h - nh}.get(anchor, (h - nh) // 2) if nh < h else 0
            box = (x, y, x + nw, y + nh)
        cropped = im.crop(box)
        key = _source_key(f)
        out = _out_name(workdir, f, key, "_cropped")
        out.write_bytes(encode(cropped, key, quality=95, source=im))
        outputs.append(out)
    return single_or_zip(outputs, workdir, "cropped_images.zip")


# --------------------------------------------------------------------------- watermark


def _font(size: int):
    from PIL import ImageFont

    path = Path(__file__).resolve().parents[1] / "fonts" / "NotoSans-Bold.ttf"
    try:
        return ImageFont.truetype(str(path), size)
    except OSError:
        return ImageFont.load_default(size)


@tool("image_watermark", accept=IMAGE_TOOL_INPUT, max_files=50)
def image_watermark(files, opts, workdir: Path) -> Path:
    from PIL import ImageDraw

    text = (opts.get("text") or "").strip()
    if not text:
        raise ToolError("Enter the watermark text.")
    rgb = tuple(int(c * 255) for c in hex_to_rgb(opts.get("color"), (1, 1, 1)))
    alpha = int(to_float(opts.get("opacity"), 0.35, 0.05, 1) * 255)
    rel = to_float(opts.get("size"), 5, 1, 30) / 100  # text height as a share of the image's shorter side
    position = opts.get("position", "bottom-right")
    rotation = to_float(opts.get("rotation"), 0, -180, 180)
    outputs = []
    for f in files:
        im = open_image(f)
        base = im.convert("RGBA")
        size = max(10, int(min(base.size) * rel))
        font = _font(size)
        l, t, r, b = font.getbbox(text)
        tw, th = r - l, b - t
        # draw the text once on its own transparent layer, rotate it, then place it
        stamp = Image.new("RGBA", (tw + size, th + size), (0, 0, 0, 0))
        ImageDraw.Draw(stamp).text((size // 2 - l, size // 2 - t), text, font=font, fill=rgb + (alpha,))
        if rotation:
            stamp = stamp.rotate(rotation, expand=True, resample=Image.Resampling.BICUBIC)
        layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
        W, H = base.size
        sw, sh = stamp.size
        pad = int(min(W, H) * 0.03)
        if position == "tiled":
            step_x, step_y = int(sw * 1.5) or 1, int(sh * 1.8) or 1
            for row, y in enumerate(range(0, H, step_y)):
                for x in range(-(step_x // 2) * (row % 2), W, step_x):
                    layer.paste(stamp, (x, y), stamp)  # stamps don't overlap, and paste clips at the edges
        else:
            v, hpos = position.split("-") if "-" in position else ("middle", "center")
            x = {"left": pad, "right": W - sw - pad}.get(hpos, (W - sw) // 2)
            y = {"top": pad, "bottom": H - sh - pad}.get(v, (H - sh) // 2)
            layer.paste(stamp, (x, y), stamp)
        result = Image.alpha_composite(base, layer)
        key = _source_key(f)
        if not FORMATS[key][2]:
            result = result.convert("RGB")
        out = _out_name(workdir, f, key, "_watermarked")
        out.write_bytes(encode(result, key, quality=92, source=im))
        outputs.append(out)
    return single_or_zip(outputs, workdir, "watermarked_images.zip")
