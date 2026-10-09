import { readFileSync } from "node:fs";
import { PDF } from "@libpdf/core";
import { beforeEach, expect, it, vi } from "vitest";
import { demoSnapshot } from "@/app/dev/return-preview/fixture";
import { renderPreparedPack } from "./render-pack";

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  binding: { fetch: vi.fn() },
  assets: vi.fn(),
  layout: true,
}));
vi.mock("@/config/hmrc-pdf-layout", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  get SA103S_PDF_LAYOUT_SIGNED_OFF() {
    return mocks.layout;
  },
}));
vi.mock("./client", () => ({
  renderHtmlPdf: mocks.render,
  resolveRenderBinding: () => mocks.binding,
}));
vi.mock("./assets", () => ({ loadPrintAssets: mocks.assets }));
vi.mock("@/lib/filing/load-templates", () => ({
  loadFilingTemplates: async () => ({
    sa100: readFileSync("public/hmrc/SA100-2026.pdf"),
    sa103s: readFileSync("public/hmrc/SA103S-2026.pdf"),
  }),
}));
const request = new Request("https://quibo.co.uk");
beforeEach(() => {
  mocks.render.mockReset();
  mocks.assets.mockReset();
  mocks.assets.mockResolvedValue({
    logoDataUrl: "data:image/svg+xml;base64,PHN2Zy8+",
    fontDataUrl: "data:font/ttf;base64,AA==",
  });
});
it("legacy_orchestration_never_contacts_renderer", async () => {
  expect(
    (
      await PDF.load(
        await renderPreparedPack({
          snapshot: demoSnapshot,
          request,
          profile: "legacy-v1",
        }),
      )
    ).getPageCount(),
  ).toBeGreaterThan(11);
  expect(mocks.render).not.toHaveBeenCalled();
  expect(mocks.assets).not.toHaveBeenCalled();
});
it("stored_content_never_reads_live_documents", async () => {
  const official = await PDF.load(readFileSync("public/hmrc/SA103S-2026.pdf"));
  official.removePage(1);
  const cover = new Uint8Array(await official.save());
  mocks.render
    .mockResolvedValueOnce(cover)
    .mockResolvedValueOnce(readFileSync("public/hmrc/SA103S-2026.pdf"));
  const snapshot = { ...demoSnapshot, answerSummary: ["Saved answer only"] };
  const bytes = await renderPreparedPack({
    snapshot,
    request,
    profile: "gotenberg-v1",
  });
  expect((await PDF.load(bytes)).getPageCount()).toBe(13);
  expect(mocks.render.mock.calls[0][0].html).toContain("DO NOT POST");
  expect(mocks.render.mock.calls[1][0].html).toContain("Saved answer only");
  expect(mocks.render.mock.calls[1][0].html).toContain(
    demoSnapshot.calculationBreakdown?.rows[0].formula,
  );
});

it("preserves_closed_coordinate_gate", async () => {
  mocks.layout = false;
  try {
    const { fillPreparedReturnPdf } = await import("@/lib/filing/sa103s-pdf");
    const { preparePaidReturn } = await import("@/lib/filing/paid-return");
    const { calculationReportBlocks } = await import(
      "@/lib/filing/calculation-report"
    );
    const prepared = preparePaidReturn(demoSnapshot, { retained: true });
    const expected = await fillPreparedReturnPdf(
      prepared,
      {
        sa100: readFileSync("public/hmrc/SA100-2026.pdf"),
        sa103s: readFileSync("public/hmrc/SA103S-2026.pdf"),
      },
      {
        overlayCoordinates: false,
        calculationBlocks: calculationReportBlocks(
          prepared,
          demoSnapshot.answerSummary ?? [],
          demoSnapshot,
        ),
      },
    );
    expect(
      await renderPreparedPack({
        snapshot: demoSnapshot,
        request,
        profile: "legacy-v1",
      }),
    ).toEqual(expected);
  } finally {
    mocks.layout = true;
  }
});
