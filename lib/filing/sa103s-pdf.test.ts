/**
 * Tests for the official-PDF filler (lib/filing/sa103s-pdf.ts). These load the REAL
 * committed templates (public/hmrc) and a fabricated sample return, so they exercise the
 * actual HMRC form structure — SA100 AcroForm fields + SA103S flat overlay — end to end.
 * No PII, no network, no store: the filler is pure.
 */

import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { PDF } from "@libpdf/core";
import { fillPreparedReturnPdf, type FilingTemplates } from "@/lib/filing/sa103s-pdf";
import { prepareSa103sReturn } from "@/lib/filing/sa103s-return";
import { SAMPLE_RETURN_INPUT } from "@/lib/filing/sample-return";

const templates: FilingTemplates = {
  sa100: new Uint8Array(readFileSync(new URL("../../public/hmrc/SA100-2026.pdf", import.meta.url))),
  sa103s: new Uint8Array(readFileSync(new URL("../../public/hmrc/SA103S-2026.pdf", import.meta.url))),
};

const prepared = prepareSa103sReturn(SAMPLE_RETURN_INPUT);

/** A PDF byte stream always begins with the "%PDF" magic. */
function isPdf(bytes: Uint8Array): boolean {
  return String.fromCharCode(...bytes.slice(0, 4)) === "%PDF";
}

describe("fillPreparedReturnPdf", () => {
  it("returns one combined, valid PDF of the SA100 (10pp) + SA103S (2pp)", async () => {
    const out = await fillPreparedReturnPdf(prepared, templates, { overlaySa103s: true });
    expect(isPdf(out)).toBe(true);
    const doc = await PDF.load(out);
    expect(doc.getPageCount()).toBe(12);
  });

  it("fills and FLATTENS the SA100 fields (no interactive fields remain)", async () => {
    const out = await fillPreparedReturnPdf(prepared, templates, { overlaySa103s: false });
    const doc = await PDF.load(out);
    const form = doc.getForm();
    // After flatten, the Name/UTR/NINO fields are baked into page content, not live fields.
    expect(form?.getFields().length ?? 0).toBe(0);
  });

  it("draws the SA103S overlay only when opted in (gated by the caller)", async () => {
    const withOverlay = await fillPreparedReturnPdf(prepared, templates, { overlaySa103s: true });
    const withoutOverlay = await fillPreparedReturnPdf(prepared, templates, { overlaySa103s: false });
    // Overlaying four figures adds page content, so the byte streams must differ.
    expect(withOverlay.length).not.toBe(withoutOverlay.length);
  });

  it("is deterministic — same input, same output bytes", async () => {
    const a = await fillPreparedReturnPdf(prepared, templates, { overlaySa103s: true });
    const b = await fillPreparedReturnPdf(prepared, templates, { overlaySa103s: true });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});
