import { expect, it, vi } from "vitest";

vi.mock("@/config/hmrc-pdf-layout", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SA_PDF_TEMPLATE_VERSION: "2026/27",
}));

import { demoSnapshot } from "@/app/dev/return-preview/fixture";
import { preparePaidReturn } from "@/lib/filing/paid-return";

it("replays retained financial forms after the current creation year changes", () => {
  expect(() => preparePaidReturn(demoSnapshot)).toThrow(
    "unsupported_form_year",
  );
  expect(
    preparePaidReturn(demoSnapshot, { retained: true }).sa103s.find(
      (box) => box.box === "20",
    )?.value,
  ).toBe(demoSnapshot.box20);
  expect(() =>
    preparePaidReturn(
      { ...demoSnapshot, taxYear: "2024/25" },
      { retained: true },
    ),
  ).toThrow("unsupported_form_year");
});
