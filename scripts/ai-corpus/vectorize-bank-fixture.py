"""Build fictional Type3-font PDFs. Input must already contain the test warning.

Requires the pinned PDF tooling requirements. Never accepts a customer PDF.
"""
import argparse
import base64
import json
from pathlib import Path

import reportlab
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (ArrayObject, DictionaryObject, EncodedStreamObject,
                          DecodedStreamObject, FloatObject, NameObject, NumberObject)
from reportlab.pdfbase.pdfmetrics import stringWidth

WARNING = "SYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT"
ASSETS = Path(__file__).parent / "assets"


def numbers(values):
    return ArrayObject([FloatObject(n) for n in values])


class GlyphPen(BasePen):
    def __init__(self, glyphs, sx, sy):
        super().__init__(glyphs)
        self.sx, self.sy, self.parts = sx, sy, []

    def coordinates(self, p):
        return f"{p[0] * self.sx:.6f} {p[1] * self.sy:.6f}"

    def _moveTo(self, p):
        self.parts.append(f"{self.coordinates(p)} m")

    def _lineTo(self, p):
        self.parts.append(f"{self.coordinates(p)} l")

    def _curveToOne(self, a, b, c):
        self.parts.append(f"{self.coordinates(a)} {self.coordinates(b)} {self.coordinates(c)} c")

    def _closePath(self):
        self.parts.append("h")

    def _endPath(self):
        pass


def vector_font(writer):
    font = TTFont(Path(reportlab.__file__).parent / "fonts" / "Vera.ttf")
    glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
    widths, differences, procs, mappings = [], [], DictionaryObject(), []
    for code in range(32, 256):
        try:
            char = bytes([code]).decode("cp1252")
        except UnicodeDecodeError:
            char = " "
        name = f"g{code}"
        width = round(stringWidth(char, "Helvetica", 1000), 6)
        widths.append(FloatObject(width))
        differences.extend([NumberObject(code), NameObject("/" + name)])
        glyph = glyphs[cmap.get(ord(char), "space")]
        pen = GlyphPen(glyphs, width / glyph.width if glyph.width else 1, -1000 / font["head"].unitsPerEm)
        glyph.draw(pen)
        content = f"{width} 0 -1000 -2000 2000 1000 d1 " + " ".join(pen.parts)
        if pen.parts:
            content += " f"
        stream = DecodedStreamObject()
        stream.set_data(content.encode("ascii"))
        procs[NameObject("/" + name)] = writer._add_object(stream)
        mappings.append(f"<{code:02X}> <{ord(char):04X}>")
    unicode = DecodedStreamObject()
    unicode.set_data(("/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Synthetic) /Ordering (Unicode) /Supplement 0 >> def /CMapName /SyntheticUnicode def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n" + "\n".join(f"{len(mappings[i:i+80])} beginbfchar\n" + "\n".join(mappings[i:i+80]) + "\nendbfchar" for i in range(0,len(mappings),80)) + "\nendcmap CMapName currentdict /CMap defineresource pop end end").encode("ascii"))
    return writer._add_object(DictionaryObject({
        NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type3"),
        NameObject("/Name"): NameObject("/QuiboFixtureVector"),
        NameObject("/FontBBox"): numbers([-1000, -2000, 2000, 1000]),
        NameObject("/FontMatrix"): numbers([.001, 0, 0, -.001, 0, 0]),
        NameObject("/FirstChar"): NumberObject(32), NameObject("/LastChar"): NumberObject(255),
        NameObject("/Widths"): ArrayObject(widths), NameObject("/CharProcs"): procs,
        NameObject("/Encoding"): DictionaryObject({NameObject("/Type"): NameObject("/Encoding"), NameObject("/Differences"): ArrayObject(differences)}),
        NameObject("/ToUnicode"): writer._add_object(unicode), NameObject("/Resources"): DictionaryObject(),
    }))


def asset_object(value, writer):
    if isinstance(value, list):
        return ArrayObject([asset_object(v, writer) for v in value])
    if isinstance(value, (int, float)):
        return FloatObject(value) if isinstance(value, float) else NumberObject(value)
    if "name" in value:
        return NameObject(value["name"])
    result = EncodedStreamObject() if "stream" in value else DictionaryObject()
    result.update({NameObject(k): asset_object(v, writer) for k,v in value["dict"].items()})
    if "stream" in value:
        result._data = base64.b64decode(value["stream"])
        return writer._add_object(result)
    return result


def main():
    args = argparse.ArgumentParser()
    args.add_argument("input", type=Path)
    args.add_argument("output", type=Path)
    args.add_argument("--negative", choices=["covered", "altered-image"])
    options = args.parse_args()
    reader = PdfReader(options.input)
    assert all(WARNING in page.extract_text() for page in reader.pages), "Only marked synthetic input is accepted"
    writer = PdfWriter()
    for page in reader.pages:
        writer.add_page(page)
    font = vector_font(writer)
    for page in writer.pages:
        fonts = page["/Resources"]["/Font"]
        for name in fonts:
            assert fonts[name]["/BaseFont"] == "/Helvetica"
            fonts[name] = font
        prefix = DecodedStreamObject()
        prefix.set_data(b"q /Opaque gs .96 g 30 150 530 390 re f Q\n")
        page["/Resources"][NameObject("/ExtGState")] = DictionaryObject({NameObject("/Opaque"): DictionaryObject({NameObject("/ca"): NumberObject(1), NameObject("/BM"): NameObject("/Normal")})})
        original = page.raw_get("/Contents")
        page[NameObject("/Contents")] = ArrayObject([writer._add_object(prefix), *(original.get_object() if isinstance(original.get_object(), ArrayObject) else [original])])
    last = writer.pages[-1]
    logo = asset_object(json.loads((ASSETS / "fscs-logo.json").read_text()), writer)
    if options.negative == "altered-image":
        logo.get_object()[NameObject("/Decode")] = numbers([1,0,1,0,1,0])
    last["/Resources"][NameObject("/XObject")] = DictionaryObject({NameObject("/RegulatoryLogo"): logo})
    paint = DecodedStreamObject()
    paint.set_data(b"q 45 0 0 43 40 765 cm /RegulatoryLogo Do Q\n")
    last["/Contents"].append(writer._add_object(paint))
    if options.negative == "covered":
        cover = DecodedStreamObject()
        cover.set_data(b"q 1 g 390 470 60 40 re f Q\n")
        writer.pages[0]["/Contents"].append(writer._add_object(cover))
    writer.add_metadata({"/Title": WARNING, "/Author": "Quibo synthetic fixture generator"})
    options.output.parent.mkdir(parents=True, exist_ok=True)
    writer.write(options.output)


if __name__ == "__main__":
    main()
