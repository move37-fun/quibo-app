import { measureText, type PDF, StandardFonts } from "@libpdf/core";
import type { CalculationReportBlock } from "./calculation-report";

// Helvetica supports these equivalent operators; normalize only typography, not values.
function printable(text: string): string {
  const normalized = text
    .replaceAll("−", "-")
    .replaceAll("→", "to")
    .replaceAll("Σ", "Sum")
    .replaceAll("\u202f", " ")
    .replaceAll("\u00a0", " ");
  return Array.from(normalized, (char) => {
    const code = char.codePointAt(0) ?? 0;
    const supported =
      char === "\n" ||
      char === "\r" ||
      char === "\t" ||
      (code >= 32 && code <= 126) ||
      (code >= 160 && code <= 255) ||
      "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–\u2014˜™š›œžŸ".includes(char);
    return supported
      ? char
      : `[U+${code.toString(16).toUpperCase().padStart(4, "0")}]`;
  }).join("");
}

/** Measure every line, splitting oversized words rather than clipping source names. */
function wrapped(
  text: string,
  font: typeof StandardFonts.Helvetica | typeof StandardFonts.HelveticaBold,
  size: number,
  width: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of printable(text).split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (measureText(candidate, font, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) {
        lines.push(line);
        line = "";
      }
      for (const char of word) {
        if (measureText(line + char, font, size) > width && line) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** Append paginated records after the official forms, never drawing into their pages. */
export function appendCalculationAppendix(
  pdf: PDF,
  blocks: readonly CalculationReportBlock[],
): void {
  if (!blocks.length) return;
  const margin = 46;
  const footerBoundary = 60;
  let number = 0;
  const newPage = () => {
    const page = pdf.addPage({ size: "a4" });
    number++;
    page.drawText("For your records: calculation breakdown", {
      x: margin,
      y: page.height - 52,
      font: StandardFonts.HelveticaBold,
      size: 14,
    });
    page.drawText(`Calculation breakdown · page ${number}`, {
      x: margin,
      y: 32,
      font: StandardFonts.Helvetica,
      size: 9,
    });
    return page;
  };
  let page = newPage();
  let y = page.height - 90;
  const advancePage = () => {
    page = newPage();
    y = page.height - 90;
  };
  // Standard PDF fonts cannot encode every source name. Preserve each unsupported
  // character explicitly instead of allowing the font encoder to drop it.
  const renderedBlocks: readonly CalculationReportBlock[] = blocks.some(
    (block) => /\[U\+[0-9A-F]+\]/.test(printable(block.text)),
  )
    ? [
        {
          kind: "paragraph",
          text: "Some source names use characters shown here as Unicode codes, for example [U+0141]. These codes preserve the original characters.",
        },
        ...blocks,
      ]
    : blocks;
  for (const block of renderedBlocks) {
    const heading = block.kind === "heading";
    const font = heading
      ? StandardFonts.HelveticaBold
      : StandardFonts.Helvetica;
    const size = heading ? 14 : 11;
    const lineHeight = heading ? 19 : 15;
    const lines = wrapped(block.text, font, size, page.width - margin * 2);
    // Reserve the first following body line with a heading where it fits on one page.
    if (heading && y - lines.length * lineHeight - 7 - 15 < footerBoundary)
      advancePage();
    for (const line of lines) {
      if (y - lineHeight < footerBoundary) advancePage();
      page.drawText(line, { x: margin, y, size, font });
      y -= lineHeight;
    }
    y -= heading ? 7 : 8;
  }
}
