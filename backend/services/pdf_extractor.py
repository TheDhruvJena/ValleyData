"""
Extract figures from scientific PDF papers using PyMuPDF.

Two-path extraction:
1. Raster images via page.get_images() — works for most embedded figures
2. Vector fallback — rasterize regions near "Figure" captions for vector-drawn charts
"""
import base64
import io
import re
from pathlib import Path
from typing import Iterator

import fitz  # PyMuPDF
from PIL import Image

MIN_WIDTH = 100
MIN_HEIGHT = 100
MIN_BYTES = 5 * 1024  # 5 KB
MAX_FIGURES_PER_PAPER = 10


def extract_figures(pdf_path: Path) -> list[dict]:
    """
    Returns list of dicts:
    {
        "image_base64": str,   # PNG base64-encoded
        "width": int,
        "height": int,
        "page": int,
        "caption": str,        # nearby text starting with "Figure" or "Fig."
    }
    """
    doc = fitz.open(str(pdf_path))
    figures = []

    for page_num, page in enumerate(doc):
        captions = _find_captions(page)

        # --- Path 1: raster images ---
        for img_info in page.get_images(full=True):
            xref = img_info[0]
            try:
                base_image = doc.extract_image(xref)
            except Exception:
                continue

            w, h = base_image["width"], base_image["height"]
            img_bytes = base_image["image"]

            if w < MIN_WIDTH or h < MIN_HEIGHT or len(img_bytes) < MIN_BYTES:
                continue

            # Convert to PNG for consistency
            png_bytes = _to_png(img_bytes, base_image.get("ext", "png"))
            if png_bytes is None:
                continue

            # Find nearest caption
            caption = _nearest_caption(page, img_info, captions)

            figures.append({
                "image_base64": base64.b64encode(png_bytes).decode(),
                "width": w,
                "height": h,
                "page": page_num + 1,
                "caption": caption,
            })

            if len(figures) >= MAX_FIGURES_PER_PAPER:
                doc.close()
                return figures

        # --- Path 2: vector fallback — rasterize regions above "Figure" captions ---
        if len(figures) < 3:
            for caption_text, caption_rect in captions:
                # Rasterize the region above the caption on this page
                figure_rect = fitz.Rect(
                    caption_rect.x0,
                    max(0, caption_rect.y0 - 300),  # 300 pts above caption
                    caption_rect.x1,
                    caption_rect.y0,
                )
                if figure_rect.is_empty or figure_rect.height < MIN_HEIGHT:
                    continue

                try:
                    clip_pixmap = page.get_pixmap(
                        matrix=fitz.Matrix(2, 2),  # 2x scale for quality
                        clip=figure_rect,
                        colorspace=fitz.csRGB,
                    )
                    png_bytes = clip_pixmap.tobytes("png")
                except Exception:
                    continue

                w, h = clip_pixmap.width, clip_pixmap.height
                if w < MIN_WIDTH or h < MIN_HEIGHT or len(png_bytes) < MIN_BYTES:
                    continue

                figures.append({
                    "image_base64": base64.b64encode(png_bytes).decode(),
                    "width": w,
                    "height": h,
                    "page": page_num + 1,
                    "caption": caption_text,
                })

                if len(figures) >= MAX_FIGURES_PER_PAPER:
                    doc.close()
                    return figures

    doc.close()
    return figures


def _find_captions(page) -> list[tuple[str, fitz.Rect]]:
    """Return list of (caption_text, rect) for text blocks starting with Figure/Fig."""
    captions = []
    blocks = page.get_text("blocks")
    fig_pattern = re.compile(r"^(Figure|Fig\.)\s*\d+", re.IGNORECASE)
    for block in blocks:
        # blocks: (x0, y0, x1, y1, text, block_no, block_type)
        if len(block) < 5:
            continue
        text = block[4].strip()
        if fig_pattern.match(text):
            rect = fitz.Rect(block[:4])
            captions.append((text[:200], rect))
    return captions


def _nearest_caption(page, img_info, captions: list) -> str:
    """Find the caption text nearest (below) the image on the page."""
    if not captions:
        return ""

    # Get approximate image rect from the page's image list
    # img_info[7] and [8] are transform matrix components — use page bbox as fallback
    try:
        img_rects = page.get_image_rects(img_info[0])
        if img_rects:
            img_rect = img_rects[0]
            best_caption = ""
            best_dist = float("inf")
            for caption_text, caption_rect in captions:
                # Prefer captions below the image
                dist = caption_rect.y0 - img_rect.y1
                if 0 <= dist < best_dist:
                    best_dist = dist
                    best_caption = caption_text
            return best_caption
    except Exception:
        pass

    return captions[0][0] if captions else ""


def _to_png(img_bytes: bytes, ext: str) -> bytes | None:
    """Convert image bytes to PNG. Returns None if conversion fails."""
    try:
        if ext.lower() == "png":
            return img_bytes
        img = Image.open(io.BytesIO(img_bytes))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return buf.getvalue()
    except Exception:
        return None
