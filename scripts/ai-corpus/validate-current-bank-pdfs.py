"""Offline checks of the committed PDF bytes, independent of model output.

Requires pdf-requirements.txt. Visual inspection remains necessary: text bounds
and source-identifier checks cannot establish typography or layout fidelity.
"""
import hashlib
import json
import re
from pathlib import Path
import pymupdf as fitz

ROOT = Path(__file__).resolve().parents[2] / "test/fixtures/ai-intake-corpus"
MARK = "SYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT"
pdfs = sorted((ROOT / "11-current-bank-statements").glob("*/inputs/bank.pdf"))
assert len(pdfs) == 22, "Expected all 22 source-layout variants"
pages = 0
rows = 0
for path in pdfs:
    provider = path.parent.parent.name
    truth = json.loads(path.with_name("source.json").read_text())
    layout = json.loads((path.parents[1] / "layout.json").read_text())
    original_path = ROOT / "10-uk-bank-statements" / provider / "inputs/bank.pdf"
    assert hashlib.sha256(original_path.read_bytes()).hexdigest() == layout["sourceSha256"]
    original = fitz.open(original_path)
    document = fitz.open(path)
    assert len(document) == len(original) == layout["sourcePages"]
    assert document.embfile_count() == 0
    full_text = "\n".join(page.get_text() for page in document)
    source_ids = set(re.findall(r"\b\d{8,}\b", "\n".join(page.get_text() for page in original)))
    assert not source_ids.intersection(re.findall(r"\b\d{8,}\b", full_text)), provider
    assert not re.search(r"\b20(?:1\d|2[0-5])\b", full_text), provider
    assert "2026" in full_text
    for index, page in enumerate(document):
        assert page.rect == original[index].rect
        assert page.get_text().count(MARK) == 2, (provider, index, "marking")
        marks = sorted(page.search_for(MARK), key=lambda rect: rect.y0)
        assert len(marks) == 2 and marks[0].y1 < 20 and marks[1].y0 > page.rect.height-20, (provider, index, "banner positions")
        assert not page.get_links()
        for block in page.get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                for span in line["spans"]:
                    rect = fitz.Rect(span["bbox"])
                    assert 0 <= rect.x0 < rect.x1 <= page.rect.width, (provider, index, span["text"])
                    assert 0 <= rect.y0 < rect.y1 <= page.rect.height, (provider, index, span["text"])
    balance = truth["openingBalancePence"]
    for tx in truth["transactions"]:
        assert "2026-04-06" <= tx["date"] <= "2027-04-05"
        assert truth["periodStart"] <= tx["date"] <= truth["periodEnd"]
        assert (tx["moneyInPence"] is None) != (tx["moneyOutPence"] is None)
        balance += (tx["moneyInPence"] or 0) - (tx["moneyOutPence"] or 0)
        assert balance == tx["runningBalancePence"]
    assert balance == truth["closingBalancePence"]
    pages += len(document)
    rows += len(truth["transactions"])
    print(f"{provider}: {len(document)} pages, {len(truth['transactions'])} posted rows, PDF checks pass")
print(f"{len(pdfs)} PDFs, {pages} pages, {rows} posted rows")
