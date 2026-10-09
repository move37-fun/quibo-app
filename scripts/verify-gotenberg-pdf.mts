import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PDF } from "@libpdf/core";
import { SURFACE } from "../config/theme";
import { assembleBrandedReturnPdf } from "../lib/filing/branded-return-pdf";
import { preparePaidReturn } from "../lib/filing/paid-return";
import { renderPrintDocuments } from "../lib/filing/print-html";
import { buildPrintModel } from "../lib/filing/print-model";
import {
  fillOfficialReturnPdf,
  fillPreparedReturnPdf,
} from "../lib/filing/sa103s-pdf";
import { type RenderBinding, renderHtmlPdf } from "../lib/pdf-rendering/client";
import type { AuthorizedFigures } from "../lib/recompute/authorization-store";
import {
  layoutSnapshot,
  unicodeSource,
} from "../test/fixtures/gotenberg/snapshots";

/** Explicit loopback fixture transport. This is never a production fallback. */
export function fixtureBinding(value: string): RenderBinding {
  const origin = new URL(value);
  assert(
    origin.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) &&
      origin.pathname === "/" &&
      !origin.username &&
      !origin.password &&
      !origin.search &&
      !origin.hash,
    "Verifier requires an exact loopback origin",
  );
  return {
    async fetch(request) {
      const response = await fetch(
        new Request(new URL(new URL(request.url).pathname, origin), request),
      );
      const headers = new Headers(response.headers);
      if (!headers.has("x-quibo-rendering-profile"))
        headers.set("x-quibo-rendering-profile", "gotenberg-v1");
      return new Response(response.body, { status: response.status, headers });
    },
  };
}
function cli(command: string, args: string[]) {
  return execFileSync(command, args, {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
}
const compact = (text: string) => text.replace(/\s+/g, "");
/** Render actual print assets; compare original HMRC text and pixels and supplied-byte assembly. */
export async function verifyGotenbergPdf(
  url: string,
  outputDir: string,
  snapshot: AuthorizedFigures = layoutSnapshot(),
  binding: RenderBinding = fixtureBinding(url),
) {
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  const assets = {
    logoDataUrl: `data:image/svg+xml;base64,${(await readFile("public/pdf/gotenberg-v1/brandmark.svg")).toString("base64")}`,
    fontDataUrl: `data:font/ttf;base64,${(await readFile("public/pdf/gotenberg-v1/nunito.ttf")).toString("base64")}`,
  };
  const templates = {
    sa100: new Uint8Array(await readFile("public/hmrc/SA100-2026.pdf")),
    sa103s: new Uint8Array(await readFile("public/hmrc/SA103S-2026.pdf")),
  };
  const prepared = preparePaidReturn(snapshot, { retained: true });
  const print = renderPrintDocuments(
    buildPrintModel(prepared, snapshot),
    assets,
  );
  assert(
    !/(?:src|href)=["']https?:/i.test(
      print.coverHtml + print.appendixHtml + print.footerHtml,
    ),
    "External HTML resource",
  );
  const cover = await renderHtmlPdf(
    {
      html: print.coverHtml,
      footerHtml: print.footerHtml,
      profile: "gotenberg-v1",
    },
    binding,
  );
  const appendix = await renderHtmlPdf(
    {
      html: print.appendixHtml,
      footerHtml: print.footerHtml,
      profile: "gotenberg-v1",
    },
    binding,
  );
  const official = await fillOfficialReturnPdf(prepared, templates, {
    overlayCoordinates: true,
  });
  const legacy = await fillPreparedReturnPdf(prepared, templates, {
    overlayCoordinates: true,
  });
  const pack = await assembleBrandedReturnPdf(official, cover, appendix);
  assert.deepEqual(
    await assembleBrandedReturnPdf(official, cover, appendix),
    pack,
    "Non-deterministic independent assembly",
  );
  const save = async (name: string, bytes: Uint8Array) => {
    const path = join(outputDir, name);
    await writeFile(path, bytes, { mode: 0o600 });
    return path;
  };
  const coverPath = await save("cover.pdf", cover),
    appendixPath = await save("appendix.pdf", appendix),
    packPath = await save("pack.pdf", pack),
    legacyPath = await save("legacy.pdf", legacy);
  for (const path of [coverPath, appendixPath, packPath, legacyPath])
    cli("qpdf", ["--check", path]);
  // Check rendered pixels, rather than trusting CSS or the print-background flag.
  for (const [path, expected] of [
    [coverPath, prepared.sa100.identifiers === "handwritten"],
    [appendixPath, Boolean(snapshot.calculationBreakdown?.rows.length)],
  ] as const) {
    if (!expected) continue;
    const raster = execFileSync(
      "pdftoppm",
      ["-f", "1", "-singlefile", "-r", "72", path],
      {
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    const header = /^P6\s+\d+\s+\d+\s+255\s/.exec(
      raster.subarray(0, 64).toString("ascii"),
    );
    assert(header, "Expected RGB raster");
    const color = [1, 3, 5].map((offset) =>
      Number.parseInt(SURFACE.paperDim.slice(offset, offset + 2), 16),
    );
    let tintedPixels = 0;
    for (
      let offset = header[0].length;
      offset + 2 < raster.length;
      offset += 3
    ) {
      if (
        color.every(
          (channel, index) => Math.abs(raster[offset + index] - channel) <= 2,
        )
      )
        tintedPixels++;
    }
    assert(
      tintedPixels > 1000,
      "Quibo section backgrounds missing from rendered PDF",
    );
  }
  const coverDoc = await PDF.load(cover),
    appendixDoc = await PDF.load(appendix),
    officialDoc = await PDF.load(official);
  assert.equal(coverDoc.getPageCount(), 1, "Cover must be exactly one page");
  for (const page of [...coverDoc.getPages(), ...appendixDoc.getPages()]) {
    assert(Math.abs(page.width - 595.28) < 1);
    assert(Math.abs(page.height - 841.89) < 1);
  }
  const text = cli("pdftotext", ["-raw", appendixPath, "-"]).replace(
    /Quibo \| Keep for your records Page \d+ of \d+/g,
    "",
  );
  for (const row of snapshot.calculationBreakdown?.rows ?? []) {
    for (const item of row.expenseDetails ?? []) {
      assert(
        compact(text).includes(compact(item.source)),
        "Saved source missing",
      );
      for (const token of item.working.split(/\s+/))
        assert(text.includes(token), "Saved working missing");
      if (item.reason)
        assert(
          compact(text).includes(compact(item.reason)),
          "Saved reason missing",
        );
    }
    assert(compact(text).includes(compact(row.result)), "Saved result missing");
  }
  for (const answer of snapshot.answerSummary ?? [])
    assert(compact(text).includes(compact(answer)), "Saved answer missing");
  if (
    (snapshot.calculationBreakdown?.rows.find((row) => row.box === "20")
      ?.expenseDetails?.length ?? 0) > 60
  ) {
    assert(text.includes(unicodeSource), "Unicode source missing");
    assert(
      (text.match(/Source/g) ?? []).length > 2,
      "Source headers must repeat",
    );
  }
  const bboxPath = join(outputDir, "appendix-bbox.html");
  cli("pdftotext", ["-bbox", appendixPath, bboxPath]);
  const bbox = await readFile(bboxPath, "utf8");
  for (const match of bbox.matchAll(
    /<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)"/g,
  )) {
    assert(
      +match[1] >= 40 && +match[3] <= 556,
      "Text outside horizontal page bounds",
    );
    assert(
      +match[2] >= 35 && +match[4] <= 828,
      "Text outside vertical page bounds",
    );
    assert(
      +match[4] <= 785 || +match[2] >= 795,
      "Content overlaps footer clearance",
    );
  }
  // Exercise both saved amendment instructions and historical missing detail.
  for (const filingStatus of ["filed", "not_filed"] as const) {
    const model = buildPrintModel(prepared, snapshot, {
      version: 2,
      filingStatus,
    });
    const documents = renderPrintDocuments(model, assets);
    const revisedCover = await renderHtmlPdf(
      {
        html: documents.coverHtml,
        footerHtml: documents.footerHtml,
        profile: "gotenberg-v1",
      },
      binding,
    );
    assert.equal(
      (await PDF.load(revisedCover)).getPageCount(),
      1,
      "Revision cover overflow",
    );
    const path = await save(`revision-${filingStatus}-cover.pdf`, revisedCover);
    assert(
      compact(cli("pdftotext", ["-raw", path, "-"])).includes(
        compact(model.guidance ?? ""),
      ),
      "Saved amendment instructions missing",
    );
  }
  const historical = { ...snapshot, calculationBreakdown: undefined };
  const historicalPrint = renderPrintDocuments(
    buildPrintModel(
      preparePaidReturn(historical, { retained: true }),
      historical,
    ),
    assets,
  );
  const historicalPdf = await renderHtmlPdf(
    {
      html: historicalPrint.appendixHtml,
      footerHtml: historicalPrint.footerHtml,
      profile: "gotenberg-v1",
    },
    binding,
  );
  const historicalPath = await save("historical-appendix.pdf", historicalPdf);
  assert(
    compact(cli("pdftotext", ["-raw", historicalPath, "-"])).includes(
      compact("An item-level breakdown was not saved for this purchase."),
    ),
    "Historical evidence notice missing",
  );
  const count = officialDoc.getPageCount();
  assert.equal(
    cli("pdftotext", [
      "-f",
      "2",
      "-l",
      String(count + 1),
      "-layout",
      packPath,
      "-",
    ]),
    cli("pdftotext", [
      "-f",
      "2",
      "-l",
      String(count + 1),
      "-layout",
      legacyPath,
      "-",
    ]),
    "Official text changed",
  );
  for (const [path, prefix] of [
    [packPath, "pack-official"],
    [legacyPath, "legacy-official"],
  ])
    cli("pdftoppm", [
      "-f",
      "2",
      "-l",
      String(count + 1),
      "-r",
      "36",
      "-png",
      path,
      join(outputDir, prefix),
    ]);
  const files = await readdir(outputDir);
  for (const file of files.filter(
    (name) => name.startsWith("pack-official") && name.endsWith(".png"),
  ))
    assert.deepEqual(
      await readFile(join(outputDir, file)),
      await readFile(
        join(outputDir, file.replace("pack-official", "legacy-official")),
      ),
      "Official pixels changed",
    );
  return {
    coverPages: 1,
    appendixPages: appendixDoc.getPageCount(),
    officialPages: count,
    deterministic: true,
    bytes: pack.byteLength,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [url, outputDir, snapshotPath] = process.argv.slice(2);
  assert(
    url && outputDir,
    "Usage: verify:pdf-rendering LOOPBACK_URL SCRATCH_DIR [LOCAL_SNAPSHOT_JSON]",
  );
  const snapshot = snapshotPath
    ? JSON.parse(await readFile(snapshotPath, "utf8"))
    : layoutSnapshot();
  console.log(
    JSON.stringify(await verifyGotenbergPdf(url, resolve(outputDir), snapshot)),
  );
}
