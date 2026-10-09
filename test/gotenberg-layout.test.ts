import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { verifyGotenbergPdf } from "@/scripts/verify-gotenberg-pdf.mjs";
import { layoutSnapshot } from "./fixtures/gotenberg/snapshots";

it.skipIf(!process.env.GOTENBERG_INTEGRATION_URL)(
  "all_saved_text_survives_long_table_unicode_and_oversized_row_not_clipped_official_pages_match_legacy",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "quibo-gotenberg-layout-"));
    const result = await verifyGotenbergPdf(
      process.env.GOTENBERG_INTEGRATION_URL as string,
      dir,
      layoutSnapshot(),
    );
    expect(result.coverPages).toBe(1);
    expect(result.appendixPages).toBeGreaterThan(3);
    expect(result.officialPages).toBe(10);
    expect(result.deterministic).toBe(true);
  },
  120_000,
);
