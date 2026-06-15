from __future__ import annotations
 
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional
from pathlib import Path
import re
import sys
import json
import unicodedata
 
from langchain_core.documents import Document
 
# ── PDF ────────────────────────────────────────────────────────────────────────
import fitz
import pdfplumber
 
# ── DOCX ───────────────────────────────────────────────────────────────────────
from docx import Document as DocxDocument
from docx.oxml.ns import qn
from docx.table import Table as DocxTable
 
# ── XLSX ───────────────────────────────────────────────────────────────────────
import openpyxl
 
# ── PPTX ───────────────────────────────────────────────────────────────────────
from pptx import Presentation
 
# ── COMMON ─────────────────────────────────────────────────────────────────────
import pandas as pd
import numpy as np
from PIL import Image
import cv2
import easyocr
import logging
 
log = logging.getLogger(__name__)
 
SUPPORTED_EXTENSIONS = {
    ".pdf", ".docx", ".doc",
    ".xlsx", ".xls", ".xlsm",
    ".pptx", ".ppt",
    ".txt", ".md", ".log",
    ".csv", ".tsv",
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tiff",
    ".epub", ".odt", ".rtf",
}
 
 
# ═══════════════════════════════════════════════════════
# OCR  (lazy-loaded singleton)
# ═══════════════════════════════════════════════════════
 
_ocr_reader: Optional[easyocr.Reader] = None
 
def _get_ocr_reader() -> easyocr.Reader:
    global _ocr_reader
    if _ocr_reader is None:
        _ocr_reader = easyocr.Reader(["en"], gpu=False, verbose=False, quantize=True)
    return _ocr_reader
 
 
# ═══════════════════════════════════════════════════════
# PATTERNS
# ═══════════════════════════════════════════════════════
 
CODE_HINT_RE = re.compile(
    r"(def |class |SELECT |FROM |WHERE |\{|\}|==|!=|<=|>=|->|#include)",
    re.IGNORECASE,
)
 
SECTION_LINE_RE = re.compile(
    r"^\s*(SECTION\s+[IVX]+|\d+(\.\d+)*\s*[\.\-]?\s+\w)",
    re.IGNORECASE,
)
 
# Page number detection
_PAGE_NUM_RE = re.compile(
    r"""
    ^
    \s*
    (
        page \s+ \d+ \s+ of \s+ \d+
      | page \s*:\s* \d+
      | -? \s* \d{1,4} \s* -?
    )
    \s*
    $
    """,
    re.IGNORECASE | re.VERBOSE,
)
 
# Header / footer detection (for repeated document banners)
_HEADER_FOOTER_RE = re.compile(
    r"(UNCONTROLLED COPY|PROPRIETARY INFORMATION|DO NOT REPRODUCE|CARSEM)",
    re.IGNORECASE
)
 
# Only strips lines that are ENTIRELY a bare page-number stamp.
# Safe for any document — no company names, no content words.
_PAGE_NUM_RE = re.compile(
    r"""
    ^
    \s*
    (
        page \s+ \d+ \s+ of \s+ \d+
      | page \s*:\s* \d+
      | -? \s* \d{1,4} \s* -?
    )
    \s*
    $
    """,
    re.IGNORECASE | re.VERBOSE,
)
 
# Unicode ligature / encoding-artifact fix table
_LIGATURE_MAP = str.maketrans({
    "\ufb00": "ff",  "\ufb01": "fi",  "\ufb02": "fl",
    "\ufb03": "ffi", "\ufb04": "ffl", "\ufb05": "st",
    "\ufb06": "st",  "\u2019": "'",   "\u2018": "'",
    "\u201c": '"',   "\u201d": '"',   "\u2013": "-",
    "\u2014": "-",   "\u00ad": "",    "\u00a0": " ",
    "\u200b": "",    "\u200c": "",
})
 
 
# ═══════════════════════════════════════════════════════
# DATA MODEL
# ═══════════════════════════════════════════════════════
 
@dataclass
class ExtractedItem:
    type: str          # "text" | "table" | "image" | "code" | "slide"
    content: Any
    meta: Dict[str, Any] = field(default_factory=dict)
 
 
# ═══════════════════════════════════════════════════════
# TEXT HELPERS
# ═══════════════════════════════════════════════════════
 
def normalize(text: str) -> str:
    """
    Clean text without losing real words:
    - Fix Unicode ligatures and encoding artifacts
    - NFC normalization for decomposed accented characters
    - Remove control characters except newlines/tabs
    - Collapse multiple spaces and excessive blank lines
    """
    if not text:
        return ""
    text = text.translate(_LIGATURE_MAP)
    text = unicodedata.normalize("NFC", text)
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()
 
 
def clean_cell(text: str) -> str:
    """Flatten to a single line — used for table cells."""
    if not text:
        return ""
    text = text.translate(_LIGATURE_MAP)
    text = unicodedata.normalize("NFC", text)
    text = text.replace("\t", " ").replace("\n", " ")
    text = re.sub(r"  +", " ", text)
    return text.strip()
 
def collapse_repeated_tokens(line: str) -> str:
    """
    Collapse repeated tokens caused by Word table cells or headers.
    Example:
    'CARSEM CARSEM CARSEM' -> 'CARSEM'
    """
    words = line.split()
    if not words:
        return line
 
    cleaned = [words[0]]
 
    for w in words[1:]:
        if w != cleaned[-1]:
            cleaned.append(w)
 
    return " ".join(cleaned)
 
 
def remove_duplicate_blocks(text: str) -> str:
    """
    Remove repeated paragraphs that occur when the same page
    is extracted twice by different PDF engines.
    """
    blocks = [b.strip() for b in text.split("\n\n") if b.strip()]
    seen = set()
    unique = []
 
    for b in blocks:
        key = re.sub(r"\s+", " ", b.lower())
        if key not in seen:
            unique.append(b)
            seen.add(key)
 
    return "\n\n".join(unique)
 
 
def strip_page_numbers(text: str) -> str:
    # """Remove lines that are entirely a page-number stamp. Nothing else."""
    # lines = [ln for ln in text.splitlines() if not _PAGE_NUM_RE.match(ln)]
    # return normalize("\n".join(lines))
    """Remove page numbers and repeating header/footer noise."""
    lines = []
 
    for ln in text.splitlines():
 
        if _PAGE_NUM_RE.match(ln):
            continue
 
        if _HEADER_FOOTER_RE.search(ln):
            continue
 
        lines.append(ln)
 
    return normalize("\n".join(lines))
 
 
def extract_section_hint(text: str) -> Optional[str]:
    for ln in text.splitlines():
        s = ln.strip()
        if not s:
            continue
        m = SECTION_LINE_RE.match(s)
        if m:
            return m.group(0).strip()
        break
    return None
 
 
def is_code_block(txt: str) -> bool:
    return bool(CODE_HINT_RE.search(txt)) and len(txt) > 40
 
 
def is_table_line(txt: str) -> bool:
    cols = re.split(r"\s{2,}|\t", txt)
    return len(cols) >= 2 and any(len(c.strip()) > 1 for c in cols)
 
 
# ═══════════════════════════════════════════════════════
# SHADOW / WATERMARK LAYER DETECTION
# ═══════════════════════════════════════════════════════
 
def _is_doubled_char_word(word: str) -> bool:
    """TTIITTLLEE → True, TITLE → False. Requires len ≥ 4 and even."""
    if len(word) < 4 or len(word) % 2 != 0:
        return False
    return all(word[i] == word[i + 1] for i in range(0, len(word) - 1, 2))
 
 
def is_shadow_text(text: str) -> bool:
    """
    Detects PDF shadow/decorative text layers. Catches two patterns:
      Pattern 1 — spaced doubles:  'CC AA RR SS EE MM'
      Pattern 2 — merged doubles:  'TTIITTLLEE SSPPEECCIIFFIICCAATTIIOONN'
    Only fires when block has ≥ 6 words and is predominantly shadow text.
    """
    words = text.split()
    if len(words) < 6:
        return False
    spaced_count = sum(
        1 for w in words
        if len(w) <= 2 and len(set(w.lower())) == 1 and w.isalpha()
    )
    if (spaced_count / len(words)) > 0.55:
        return True
    long_words = [w for w in words if len(w) >= 4]
    if long_words:
        doubled_count = sum(1 for w in long_words if _is_doubled_char_word(w))
        if (doubled_count / len(long_words)) > 0.45:
            return True
    return False
 
 
# ═══════════════════════════════════════════════════════
# OCR HELPERS
# ═══════════════════════════════════════════════════════
 
def ocr_image_path(image_path: Path) -> str:
    """OCR a saved image file. Returns cleaned text string."""
    try:
        img = cv2.imread(str(image_path))
        if img is None:
            return ""
        h, w = img.shape[:2]
        if w < 50 or h < 20:
            return ""
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        if gray.std() < 8.0:
            return ""
        if w < 1000:
            gray = cv2.resize(gray, (w * 2, h * 2), interpolation=cv2.INTER_CUBIC)
        gray = cv2.fastNlMeansDenoising(gray, h=15)
        _, gray = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        results = _get_ocr_reader().readtext(gray, paragraph=True)
        texts   = [r[1] for r in results if r[2] > 0.3]
        return normalize(" ".join(texts))
    except Exception as e:
        log.warning(f"OCR error for {image_path.name}: {e}")
        return ""
 
 
def ocr_pil_image(pil_img: Image.Image):
    """
    Run EasyOCR on a PIL image.
    Returns (table_rows: list[list[str]], ocr_text: str).
    table_rows groups OCR results by Y-coordinate for table detection.
    """
    img  = np.array(pil_img)
    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
    gray = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, 15, 3
    )
    try:
        results = _get_ocr_reader().readtext(gray, detail=1)
    except Exception as e:
        log.warning(f"OCR error: {e}")
        return [], ""
 
    rows: Dict[int, List[str]] = {}
    texts: List[str] = []
    threshold = 20
    for box, txt, conf in results:
        if conf < 0.20:
            continue
        texts.append(txt)
        y = int(box[0][1])
        if not rows:
            rows[y] = [txt]
            continue
        nearest = min(rows.keys(), key=lambda k: abs(k - y))
        if abs(nearest - y) < threshold:
            rows[nearest].append(txt)
        else:
            rows[y] = [txt]
 
    table    = [rows[k] for k in sorted(rows)]
    ocr_text = normalize(" ".join(texts))
    return table, ocr_text
 
 
# ═══════════════════════════════════════════════════════
# PYMUPDF TEXT LINE EXTRACTOR
# ═══════════════════════════════════════════════════════
 
def _pdf_text_lines(page) -> List[Dict]:
    """
    Extract text lines with (x, y) from a PyMuPDF page.
    5px Y-bucket keeps adjacent rows distinct while aligning same-row text.
    """
    results = []
    raw = page.get_text("rawdict")
    for block in raw.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            parts = []
            for span in line.get("spans", []):
                if "text" in span:
                    parts.append(span["text"])
                elif "chars" in span:
                    parts.append("".join(c["c"] for c in span["chars"]))
            txt = "".join(parts)
            if txt.strip():
                results.append({
                    "text": txt,
                    "x": round(line["bbox"][0], 1),
                    "y": round(line["bbox"][1], 1),
                })
    results.sort(key=lambda r: (round(r["y"] / 5) * 5, r["x"]))
    return results
 
 
# ═══════════════════════════════════════════════════════
# PDF EXTRACTOR
# ═══════════════════════════════════════════════════════
 
def extract_pdf(pdf_path: Path, tmp_dir: Optional[Path] = None) -> dict:
    import tempfile
    _tmp = tempfile.mkdtemp() if tmp_dir is None else None
    work_dir = Path(_tmp) if _tmp else tmp_dir
    img_dir  = work_dir / "images"
    img_dir.mkdir(parents=True, exist_ok=True)
 
    doc   = fitz.open(str(pdf_path))
    items: List[ExtractedItem] = []
    log.info(f"[PDF] {pdf_path.name} — {doc.page_count} pages")
 
    # Pre-cache pdfplumber tables
    plumber_tables: Dict[int, List] = {}
    with pdfplumber.open(pdf_path) as pdf:
        for i, p in enumerate(pdf.pages):
            try:
                plumber_tables[i + 1] = p.extract_tables() or []
            except Exception:
                plumber_tables[i + 1] = []
 
    for page_idx in range(doc.page_count):
        page_no   = page_idx + 1
        fitz_page = doc.load_page(page_idx)
 
        # ── Primary: PyMuPDF rawdict ─────────────────────────────
        raw_lines    = _pdf_text_lines(fitz_page)
        ordered_text = "\n".join(l["text"] for l in raw_lines)
        # cleaned      = strip_page_numbers(ordered_text)
        cleaned = remove_duplicate_blocks(
            strip_page_numbers(ordered_text)
        )
 
        # ── Secondary: pdfplumber (Type3 / CID-keyed fonts) ──────
        if not cleaned.strip() or len(cleaned.split()) < 5:
            try:
                with pdfplumber.open(pdf_path) as pdf:
                    raw_pb = pdf.pages[page_idx].extract_text(
                        x_tolerance=3, y_tolerance=3
                    )
                if raw_pb:
                    # pb_text = strip_page_numbers(normalize(raw_pb))
                    pb_text = remove_duplicate_blocks(
                        strip_page_numbers(normalize(raw_pb))
                    )
                    if len(pb_text.split()) > len(cleaned.split()):
                        cleaned = pb_text
            except Exception:
                pass
 
        # ── Tertiary: full-page OCR for scanned pages ────────────
        if not cleaned.strip():
            pix    = fitz_page.get_pixmap(
                matrix=fitz.Matrix(3, 3),
                colorspace=fitz.csGRAY,
            )
            pg_img = img_dir / f"page_{page_no}_full.png"
            pix.save(str(pg_img))
            ocr_text = ocr_image_path(pg_img)
            if ocr_text and not is_shadow_text(ocr_text):
                cleaned = ocr_text
 
        if cleaned.strip() and not is_shadow_text(cleaned):
            sec  = extract_section_hint(cleaned)
            meta = {"page": page_no, "source": "pymupdf"}
            if sec:
                meta["section_hint"] = sec
            items.append(ExtractedItem(type="text", content=cleaned, meta=meta))
            if is_code_block(cleaned):
                items.append(ExtractedItem(
                    type="code", content=cleaned, meta={"page": page_no}
                ))
 
        # ── Whitespace-heuristic tables ──────────────────────────
        table_lines = [l["text"] for l in raw_lines if is_table_line(l["text"])]
        temp: List[str] = []
        grouped: List[List[str]] = []
        for row in table_lines:
            if is_table_line(row):
                temp.append(row)
            else:
                if len(temp) >= 2:
                    grouped.append(temp)
                temp = []
        if len(temp) >= 2:
            grouped.append(temp)
 
        for i, tbl in enumerate(grouped):
            rows       = [re.split(r"\s{2,}|\t", r) for r in tbl]
            table_text = "\n".join("\t".join(row) for row in rows)
            if not is_shadow_text(table_text):
                items.append(ExtractedItem(
                    type="table",
                    content=table_text,
                    meta={"page": page_no, "source": "table_heuristic"},
                ))
 
        # ── pdfplumber ruled tables ──────────────────────────────
        for ti, table in enumerate(plumber_tables.get(page_no, [])):
            if not table or len(table) < 2:
                continue
            cleaned_rows = [[clean_cell(c) if c else "" for c in row] for row in table]
            table_text   = "\n".join("\t".join(row) for row in cleaned_rows)
            if not is_shadow_text(table_text):
                items.append(ExtractedItem(
                    type="table",
                    content=table_text,
                    meta={"page": page_no, "source": "table_pdfplumber"},
                ))
 
        # ── Embedded images + OCR ────────────────────────────────
        for ii, img_ref in enumerate(fitz_page.get_images(full=True)):
            base     = doc.extract_image(img_ref[0])
            img_path = img_dir / f"page_{page_no}_{ii}.{base['ext']}"
            img_path.write_bytes(base["image"])
            try:
                pil_img = Image.open(img_path).convert("RGB")
            except Exception:
                continue
            table, ocr_txt = ocr_pil_image(pil_img)
            if len(table) >= 3:
                table_text = "\n".join(
                    "\t".join(str(c) for c in row) for row in table
                )
                if not is_shadow_text(table_text):
                    items.append(ExtractedItem(
                        type="table",
                        content=table_text,
                        meta={"page": page_no, "source": "table_easyocr"},
                    ))
            if ocr_txt and not is_shadow_text(ocr_txt):
                items.append(ExtractedItem(
                    type="image",
                    content={"ocr_text": ocr_txt},
                    meta={"page": page_no, "source": "image_ocr"},
                ))
 
    # ── Annotations ──────────────────────────────────────────────
    for page_idx in range(doc.page_count):
        for annot in doc[page_idx].annots():
            content = annot.info.get("content", "").strip()
            if content and not is_shadow_text(content):
                items.append(ExtractedItem(
                    type="text",
                    content=normalize(content),
                    meta={"page": page_idx + 1, "source": "annotation"},
                ))
 
    doc.close()
    return _wrap_output(pdf_path, doc.page_count if not doc.is_closed else 0, items)
 
 
# ═══════════════════════════════════════════════════════
# DOCX EXTRACTOR
# ═══════════════════════════════════════════════════════
 
def _docx_iter_block_items(doc_obj):
    """
    Yield (block_type, obj) in true document order by walking the XML body.
    Avoids python-docx's separate flat lists which lose interleaving and
    cause double-extraction of table cell text.
    """
    from docx.oxml.ns import qn as _qn
    from docx.text.paragraph import Paragraph
 
    body = doc_obj.element.body
    for child in body.iterchildren():
        tag = child.tag.split("}")[-1]
        if tag == "p":
            yield "para", Paragraph(child, doc_obj)
        elif tag == "tbl":
            yield "table", DocxTable(child, doc_obj)
 
 
def _extract_table_text(table) -> str:
    # """
    # Extract DOCX table text while removing duplicated
    # cells caused by merged columns.
    # """
 
    rows = []
 
    for row in table.rows:
 
        row_cells = []
        prev_text = None
 
        for cell in row.cells:
 
            txt = clean_cell(cell.text)
 
            if not txt:
                continue
 
            if txt == prev_text:
                continue
 
            row_cells.append(txt)
            prev_text = txt
 
        if row_cells:
            rows.append(row_cells)
 
    return "\n".join("\t".join(row) for row in rows)
 
 
def extract_docx(docx_path: Path, tmp_dir: Optional[Path] = None) -> dict:
    import tempfile
    import subprocess
 
    _tmp = tempfile.mkdtemp() if tmp_dir is None else None
    work_dir  = Path(_tmp) if _tmp else tmp_dir
    work_path = docx_path
 
    # Convert .doc → .docx if needed
    if docx_path.suffix.lower() == ".doc":
        subprocess.run(
            ["soffice", "--headless", "--convert-to", "docx",
             "--outdir", str(work_dir), str(docx_path)],
            check=True, capture_output=True,
        )
        work_path = work_dir / (docx_path.stem + ".docx")
 
    doc_obj = DocxDocument(str(work_path))
    items: List[ExtractedItem] = []
    log.info(f"[DOCX] {docx_path.name}")
 
    para_buffer: List[str] = []
    section_no = 0
    table_idx  = 0
 
    def flush_paras():
        nonlocal section_no
        if not para_buffer:
            return
        # text = normalize("\n".join(para_buffer))
        text = normalize("\n".join(
            collapse_repeated_tokens(l) for l in para_buffer
        ))
        para_buffer.clear()
        if not text.strip():
            return
        sec  = extract_section_hint(text)
        meta = {"section": section_no, "source": "docx_paragraph"}
        if sec:
            meta["section_hint"] = sec
        items.append(ExtractedItem(type="text", content=text, meta=meta))
        if is_code_block(text):
            items.append(ExtractedItem(
                type="code", content=text, meta={"section": section_no}
            ))
        section_no += 1
 
    for block_type, obj in _docx_iter_block_items(doc_obj):
        if block_type == "para":
            txt = obj.text
            if txt.strip():
                para_buffer.append(txt)
        elif block_type == "table":
            flush_paras()
            table_text = _extract_table_text(obj)
            if table_text.strip():
                items.append(ExtractedItem(
                    type="table",
                    content=table_text,
                    meta={"table_index": table_idx, "source": "docx_table"},
                ))
            table_idx += 1
 
    flush_paras()
 
    # ── Headers and footers ──────────────────────────────────────
    for section in doc_obj.sections:
        for hf in [
            section.header,         section.footer,
            section.even_page_header, section.even_page_footer,
            section.first_page_header, section.first_page_footer,
        ]:
            if hf is None:
                continue
            try:
                for para in hf.paragraphs:
                    # text = normalize(para.text)
                    text = normalize(collapse_repeated_tokens(para.text))
                    if text and len(text.split()) > 2 and not _PAGE_NUM_RE.match(text):
                        items.append(ExtractedItem(
                            type="text",
                            content=text,
                            meta={"source": "docx_header_footer"},
                        ))
            except Exception:
                pass
 
    # ── Text boxes ───────────────────────────────────────────────
    for idx, txbx in enumerate(doc_obj.element.body.iter(qn("w:txbxContent"))):
        parts = []
        for p in txbx.iter(qn("w:p")):
            line = "".join(r.text for r in p.iter(qn("w:t")) if r.text)
            if line.strip():
                parts.append(line.strip())
        if parts:
            text = normalize("\n".join(parts))
            if text:
                items.append(ExtractedItem(
                    type="text",
                    content=text,
                    meta={"textbox_index": idx, "source": "docx_textbox"},
                ))
 
    # ── Embedded images + OCR ────────────────────────────────────
    img_dir = work_dir / "images"
    img_dir.mkdir(parents=True, exist_ok=True)
    for idx, rel in enumerate(doc_obj.part.rels.values()):
        if "image" in rel.reltype:
            try:
                ext      = rel.target_part.content_type.split("/")[-1]
                img_path = img_dir / f"docx_img_{idx}.{ext}"
                img_path.write_bytes(rel.target_part.blob)
                pil_img        = Image.open(img_path).convert("RGB")
                table, ocr_txt = ocr_pil_image(pil_img)
                if len(table) >= 3:
                    table_text = "\n".join(
                        "\t".join(str(c) for c in row) for row in table
                    )
                    items.append(ExtractedItem(
                        type="table",
                        content=table_text,
                        meta={"image_index": idx, "source": "docx_image_table"},
                    ))
                if ocr_txt and not is_shadow_text(ocr_txt):
                    items.append(ExtractedItem(
                        type="image",
                        content={"ocr_text": ocr_txt},
                        meta={"image_index": idx, "source": "docx_image_ocr"},
                    ))
            except Exception as e:
                log.warning(f"DOCX image error: {e}")
 
    return _wrap_output(docx_path, section_no, items)
 
 
# ═══════════════════════════════════════════════════════
# XLSX EXTRACTOR
# ═══════════════════════════════════════════════════════
 
def extract_xlsx(xlsx_path: Path, tmp_dir: Optional[Path] = None) -> dict:
    import tempfile
 
    _tmp     = tempfile.mkdtemp() if tmp_dir is None else None
    work_dir = Path(_tmp) if _tmp else tmp_dir
    ext      = xlsx_path.suffix.lower().lstrip(".")
    items: List[ExtractedItem] = []
    log.info(f"[XLSX] {xlsx_path.name}")
 
    if ext in ("xlsx", "xlsm"):
        wb      = openpyxl.load_workbook(str(xlsx_path), data_only=True)
        img_dir = work_dir / "images"
        img_dir.mkdir(parents=True, exist_ok=True)
 
        for sheet_idx, ws in enumerate(wb.worksheets):
            data = []
            for row in ws.iter_rows(values_only=True):
                cleaned_row = [str(c) if c is not None else "" for c in row]
                if any(c.strip() for c in cleaned_row):
                    data.append(cleaned_row)
 
            if data:
                table_text = "\n".join(",".join(row) for row in data)
                items.append(ExtractedItem(
                    type="table",
                    content=table_text,
                    meta={"sheet_name": ws.title, "source": "xlsx_table"},
                ))
 
            text_cells = []
            for row in ws.iter_rows(values_only=True):
                for cell in row:
                    if isinstance(cell, str) and len(cell.strip()) > 40:
                        text_cells.append(cell.strip())
            if text_cells:
                combined = normalize("\n".join(text_cells))
                if combined:
                    items.append(ExtractedItem(
                        type="text",
                        content=combined,
                        meta={"sheet_name": ws.title, "source": "xlsx_text_cells"},
                    ))
 
            for img_idx, img_obj in enumerate(getattr(ws, "_images", [])):
                try:
                    img_bytes = img_obj._data()
                    img_path  = img_dir / f"xlsx_sheet{sheet_idx}_img{img_idx}.png"
                    img_path.write_bytes(img_bytes)
                    pil_img        = Image.open(img_path).convert("RGB")
                    table, ocr_txt = ocr_pil_image(pil_img)
                    if len(table) >= 3:
                        table_text = "\n".join(
                            "\t".join(str(c) for c in row) for row in table
                        )
                        items.append(ExtractedItem(
                            type="table",
                            content=table_text,
                            meta={"sheet_name": ws.title, "source": "xlsx_image_table"},
                        ))
                    if ocr_txt and not is_shadow_text(ocr_txt):
                        items.append(ExtractedItem(
                            type="image",
                            content={"ocr_text": ocr_txt},
                            meta={"sheet_name": ws.title, "source": "xlsx_image_ocr"},
                        ))
                except Exception as e:
                    log.warning(f"XLSX image error: {e}")
 
    else:
        # Fallback for .xls / .ods via pandas
        engine = {"xls": "xlrd", "ods": "odf"}.get(ext, "openpyxl")
        xl     = pd.ExcelFile(str(xlsx_path), engine=engine)
        for sheet_name in xl.sheet_names:
            df         = xl.parse(sheet_name, header=None).fillna("").astype(str)
            table_text = df.to_csv(index=False, header=False)
            items.append(ExtractedItem(
                type="table",
                content=table_text,
                meta={"sheet_name": sheet_name, "source": "spreadsheet"},
            ))
 
    return _wrap_output(xlsx_path, len(items), items)
 
 
# ═══════════════════════════════════════════════════════
# PPTX EXTRACTOR
# ═══════════════════════════════════════════════════════
 
def extract_pptx(pptx_path: Path, tmp_dir: Optional[Path] = None) -> dict:
    import tempfile
    import subprocess
 
    _tmp     = tempfile.mkdtemp() if tmp_dir is None else None
    work_dir  = Path(_tmp) if _tmp else tmp_dir
    work_path = pptx_path
 
    if pptx_path.suffix.lower() == ".ppt":
        subprocess.run(
            ["soffice", "--headless", "--convert-to", "pptx",
             "--outdir", str(work_dir), str(pptx_path)],
            check=True, capture_output=True,
        )
        work_path = work_dir / (pptx_path.stem + ".pptx")
 
    prs     = Presentation(str(work_path))
    items: List[ExtractedItem] = []
    img_dir = work_dir / "images"
    img_dir.mkdir(parents=True, exist_ok=True)
    log.info(f"[PPTX] {pptx_path.name} — {len(prs.slides)} slides")
 
    for slide_idx, slide in enumerate(prs.slides):
        slide_no    = slide_idx + 1
        slide_texts: List[str] = []
 
        for shape in slide.shapes:
            if shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    txt = " ".join(run.text for run in para.runs).strip()
                    if not txt:
                        txt = para.text.strip()
                    if txt:
                        slide_texts.append(normalize(txt))
 
            if shape.has_table:
                rows = [
                    [clean_cell(cell.text) for cell in row.cells]
                    for row in shape.table.rows
                ]
                table_text = "\n".join("\t".join(row) for row in rows)
                if table_text.strip():
                    items.append(ExtractedItem(
                        type="table",
                        content=table_text,
                        meta={"slide": slide_no, "source": "pptx_table"},
                    ))
 
            if shape.shape_type == 13:  # PICTURE
                try:
                    ext      = shape.image.ext or "png"
                    img_path = img_dir / f"pptx_slide{slide_no}_{shape.shape_id}.{ext}"
                    img_path.write_bytes(shape.image.blob)
                    pil_img        = Image.open(img_path).convert("RGB")
                    table, ocr_txt = ocr_pil_image(pil_img)
                    if len(table) >= 3:
                        table_text = "\n".join(
                            "\t".join(str(c) for c in row) for row in table
                        )
                        items.append(ExtractedItem(
                            type="table",
                            content=table_text,
                            meta={"slide": slide_no, "source": "pptx_image_table"},
                        ))
                    if ocr_txt and not is_shadow_text(ocr_txt):
                        items.append(ExtractedItem(
                            type="image",
                            content={"ocr_text": ocr_txt},
                            meta={"slide": slide_no, "source": "pptx_image_ocr"},
                        ))
                except Exception as e:
                    log.warning(f"PPTX image error slide {slide_no}: {e}")
 
        if slide_texts:
            combined = normalize("\n".join(slide_texts))
            if combined and not is_shadow_text(combined):
                sec  = extract_section_hint(combined)
                meta = {"slide": slide_no, "source": "pptx_slide"}
                if sec:
                    meta["section_hint"] = sec
                items.append(ExtractedItem(type="slide", content=combined, meta=meta))
 
        if slide.has_notes_slide:
            notes_tf  = slide.notes_slide.notes_text_frame
            notes_txt = normalize("\n".join(p.text for p in notes_tf.paragraphs))
            if notes_txt:
                items.append(ExtractedItem(
                    type="text",
                    content=notes_txt,
                    meta={"slide": slide_no, "source": "pptx_notes"},
                ))
 
    return _wrap_output(pptx_path, len(prs.slides), items)
 
 
# ═══════════════════════════════════════════════════════
# CSV / PLAIN TEXT / IMAGE / PANDOC
# ═══════════════════════════════════════════════════════
 
def extract_csv(file_path: Path) -> dict:
    sep   = "\t" if file_path.suffix.lower() == ".tsv" else ","
    df    = pd.read_csv(str(file_path), sep=sep, dtype=str).fillna("")
    items = [ExtractedItem(
        type="table",
        content=df.to_csv(index=False),
        meta={"source": "csv"},
    )]
    return _wrap_output(file_path, 1, items)
 
 
def extract_txt(txt_path: Path) -> dict:
    raw     = txt_path.read_text(encoding="utf-8", errors="replace")
    text    = normalize(raw)
    items: List[ExtractedItem] = []
 
    if text.strip():
        items.append(ExtractedItem(
            type="text", content=text, meta={"source": "plaintext"}
        ))
        if is_code_block(text):
            items.append(ExtractedItem(
                type="code", content=text, meta={}
            ))
 
    table_lines = [ln for ln in text.splitlines() if is_table_line(ln)]
    if len(table_lines) >= 2:
        rows       = [re.split(r"\s{2,}|\t", r) for r in table_lines]
        table_text = "\n".join("\t".join(row) for row in rows)
        items.append(ExtractedItem(
            type="table", content=table_text, meta={"source": "plaintext_table"}
        ))
 
    return _wrap_output(txt_path, 1, items)
 
 
def extract_image_file(file_path: Path, tmp_dir: Optional[Path] = None) -> dict:
    import tempfile
    import shutil
 
    _tmp     = tempfile.mkdtemp() if tmp_dir is None else None
    work_dir = Path(_tmp) if _tmp else tmp_dir
    dest     = work_dir / file_path.name
    shutil.copy2(file_path, dest)
    items: List[ExtractedItem] = []
 
    try:
        pil_img        = Image.open(dest).convert("RGB")
        table, ocr_txt = ocr_pil_image(pil_img)
        if len(table) >= 3:
            table_text = "\n".join(
                "\t".join(str(c) for c in row) for row in table
            )
            items.append(ExtractedItem(
                type="table", content=table_text,
                meta={"source": "image_table_easyocr"},
            ))
        if ocr_txt and not is_shadow_text(ocr_txt):
            items.append(ExtractedItem(
                type="image", content={"ocr_text": ocr_txt},
                meta={"source": "image_ocr"},
            ))
    except Exception as e:
        log.warning(f"Image extraction error: {e}")
 
    return _wrap_output(file_path, 1, items)
 
 
def extract_via_pandoc(file_path: Path) -> dict:
    import subprocess
    result = subprocess.run(
        ["pandoc", str(file_path), "-t", "plain"],
        capture_output=True, text=True,
    )
    text  = normalize(result.stdout)
    items = [ExtractedItem(
        type="text", content=text, meta={"source": file_path.suffix}
    )] if text else []
    return _wrap_output(file_path, 1, items)
 
 
# ═══════════════════════════════════════════════════════
# OUTPUT WRAPPER
# ═══════════════════════════════════════════════════════
 
def _wrap_output(doc_path: Path, total_units: int, items: List[ExtractedItem]) -> dict:
    return {
        "doc_path":    str(doc_path),
        "format":      doc_path.suffix.lower(),
        "total_units": total_units,
        "items": [
            {"type": i.type, "content": i.content, "meta": i.meta}
            for i in items
        ],
    }
 
 
# ═══════════════════════════════════════════════════════
# DISPATCHER
# ═══════════════════════════════════════════════════════
 
def extract_document(doc_path: Path) -> dict:
    ext = doc_path.suffix.lower()
 
    if ext == ".pdf":
        return extract_pdf(doc_path)
    if ext in (".docx", ".doc"):
        return extract_docx(doc_path)
    if ext in (".xlsx", ".xls", ".xlsm", ".ods"):
        return extract_xlsx(doc_path)
    if ext in (".pptx", ".ppt"):
        return extract_pptx(doc_path)
    if ext in (".csv", ".tsv"):
        return extract_csv(doc_path)
    if ext in (".txt", ".md", ".log"):
        return extract_txt(doc_path)
    if ext in (".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tiff"):
        return extract_image_file(doc_path)
    if ext in (".epub", ".odt", ".rtf"):
        return extract_via_pandoc(doc_path)
 
    raise ValueError(
        f"Unsupported format '{ext}'. "
        f"Supported: {', '.join(sorted(SUPPORTED_EXTENSIONS))}"
    )
 
 
# ═══════════════════════════════════════════════════════
# LANGCHAIN LOADER CLASS
# ═══════════════════════════════════════════════════════
 
class DefaultExtractorLoader:
    """
    Universal document loader using local extraction libraries.
    Matches the .load() -> List[Document] interface used by
    MistralLoader and MinerULoader.
    """
 
    def __init__(self, file_path: str, mime_type: str = None):
        self.file_path = Path(file_path)
        self.mime_type = mime_type
        if not self.file_path.exists():
            raise FileNotFoundError(f"File not found: {file_path}")
 
    def load(self) -> List[Document]:
        log.info(f"DefaultExtractorLoader: processing {self.file_path.name}")
 
        try:
            result = extract_document(self.file_path)
 
            # ===== SAVE OUTPUT EVERY TIME =====
            output_dir = Path("extraction_outputs")
            output_dir.mkdir(exist_ok=True)
 
            output_file = output_dir / f"{self.file_path.stem}_extracted.json"
 
            with open(output_file, "w", encoding="utf-8") as f:
                json.dump(result, f, indent=2, ensure_ascii=False)
 
            log.info(f"Extraction saved to {output_file}")
 
        except Exception as e:
            log.error(f"DefaultExtractorLoader failed for {self.file_path.name}: {e}")
            return [Document(
                page_content=f"Error processing file: {e}",
                metadata={"error": "processing_failed",
                          "file_name": self.file_path.name},
            )]
 
        docs = []
        for item in result.get("items", []):
            content = item.get("content", "")
            # Flatten non-string content (dicts with ocr_text, etc.)
            if isinstance(content, dict):
                content = content.get("ocr_text", "") or str(content)
            content = str(content).strip()
            if not content:
                continue
            meta = item.get("meta", {})
            meta["file_name"] = self.file_path.name
            meta["item_type"] = item.get("type", "")
            if self.mime_type:
                meta["mime_type"] = self.mime_type
            docs.append(Document(page_content=content, metadata=meta))
 
        log.info(
            f"DefaultExtractorLoader: produced {len(docs)} chunks "
            f"from {self.file_path.name}"
        )
        return docs
 
 
# ═══════════════════════════════════════════════════════
# CLI  — accepts any file path as argument
# ═══════════════════════════════════════════════════════
 
if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python default_extractor.py <file_path>")
        sys.exit(1)
 
    doc_path = Path(sys.argv[1])
    if not doc_path.exists():
        print(f"File not found: {doc_path}")
        sys.exit(1)
 
    result   = extract_document(doc_path)
    out_json = Path("extracted_all.json")
 
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
 
    print("\n✅ EXTRACTION COMPLETE")
    print(f"   Format : {result['format']}")
    print(f"   Units  : {result['total_units']}")
    print(f"   Items  : {len(result['items'])}")
    print(f"   JSON   : {out_json}")