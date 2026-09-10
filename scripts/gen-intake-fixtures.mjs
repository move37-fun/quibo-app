/**
 * Generate the DELIBERATELY BROKEN document fixtures for
 * docs/document-intake-test-plan.md — the pass/fail corpus the repo did not have.
 *
 * WHY THIS EXISTS: every existing fixture is built to PASS. `gen-statements.mjs` and
 * `gen-cis-statements.mjs` derive every balance in pence precisely so their sets cannot
 * drift, and `test/fixtures/rich-specimen/` is a golden master. Nothing in the repo
 * produces a file that is supposed to be refused, so every rejection path — the 15MB
 * boundary, the MIME set, the file caps, `balance_mismatch`, `period_gap`,
 * `declared_unreadable`, the CIS ±1p allowance — has only ever been exercised by unit
 * tests against hand-built objects, never by a real file going through a real door.
 *
 * Each emitted file is paired with its expected outcome in `manifest.json`, so the test
 * plan's §4 and §5 can be checked against a written expectation rather than from memory.
 *
 * ⚠️ TWO FIXTURES CANNOT BE GENERATED HERE and the script says so rather than emitting a
 * file that only looks right:
 *   · a password-protected PDF needs qpdf (or Preview) — see PASSWORD_README below
 *   · nothing here can predict what a password-protected or text-less PDF actually
 *     returns, because the pipeline has no code path for either (test plan §9 finding 5)
 *
 * Every page is watermarked as specimen test data. The bank, the issuer, the contractor
 * and the subcontractor are all FICTIONAL and match the other two generators so the three
 * families describe one coherent (fake) business.
 *
 * Usage:  node scripts/gen-intake-fixtures.mjs [outDir]
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const OUT_DIR =
  process.argv[2] ??
  join(process.env.HOME, "Downloads", "quibo-intake-fixtures");

/* ─────────────────────────────── helpers ───────────────────────────────────── */

const p = (pounds) => Math.round(pounds * 100);
const fmt = (pence) =>
  (pence / 100).toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const iso = (d) => d.toISOString().slice(0, 10);
const human = (d) =>
  d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** The per-file ceiling, in bytes. `MAX_STATEMENT_FILE_MB` (15) × 1024 × 1024. */
const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15,728,640

/** Every entry lands in manifest.json next to the files. */
const manifest = [];
const record = (file, door, expected, note) =>
  manifest.push({ file, door, expected, note });

/* ───────────────────────────── the bank statement ──────────────────────────── */

const SPECIMEN_CSS = `
  @page { size: A4; margin: 14mm; }
  body { font: 11px/1.45 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #111; }
  .specimen { position: fixed; inset: 0; display: flex; align-items: center;
    justify-content: center; transform: rotate(-24deg); font-size: 46px; font-weight: 800;
    color: rgba(200,0,0,.12); text-align: center; line-height: 1.3; pointer-events: none; }
  h1 { font-size: 17px; margin: 0; letter-spacing: .3px; }
  .sub { color: #555; margin: 2px 0 14px; }
  .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 18px;
    border: 1px solid #ddd; padding: 10px 12px; margin-bottom: 14px; }
  .lbl { color: #666; font-size: 9px; text-transform: uppercase; letter-spacing: .6px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 5px 6px; border-bottom: 1px solid #eee; vertical-align: top; }
  th { text-align: left; font-size: 9px; text-transform: uppercase;
    letter-spacing: .6px; color: #666; border-bottom: 1px solid #bbb; }
  td.n, th.n { text-align: right; white-space: nowrap; }
  .foot { margin-top: 16px; color: #666; font-size: 9px; line-height: 1.5; }
  .redacted { display: inline-block; background: #111; color: #111; border-radius: 1px; }
`;

/**
 * One bank statement page. Every balance is passed in rather than derived, because the
 * whole point of several of these fixtures is that the printed figure does NOT match the
 * lines — deriving it would make the broken cases impossible to express.
 */
const bankPage = ({
  index,
  start,
  end,
  openingPence,
  closingPence,
  lines,
  showOpening = true,
  obscureFirstAmount = false,
}) => `<!doctype html>
<meta charset="utf-8">
<style>${SPECIMEN_CSS}</style>
<div class="specimen">SPECIMEN &mdash; TEST DATA<br>NOT A GENUINE BANK STATEMENT<br>Generated for Quibo testing</div>
<h1>Specimen Bank</h1>
<div class="sub">Business Current Account &middot; Statement ${index}</div>
<div class="meta">
  <div><span class="lbl">Account name</span><br><strong>R J TESTWORTH T/A TESTWORTH PLUMBING</strong></div>
  <div><span class="lbl">Account number</span><br><strong>&bull;&bull;&bull;&bull; 4417</strong></div>
  <div><span class="lbl">Statement period</span><br><strong>${human(start)} &ndash; ${human(end)}</strong></div>
  ${
    showOpening
      ? `<div><span class="lbl">Opening balance</span><br><strong>&pound;${fmt(openingPence)}</strong></div>`
      : `<div><span class="lbl">Brought forward</span><br><strong>see previous statement</strong></div>`
  }
  <div><span class="lbl">Closing balance</span><br><strong>&pound;${fmt(closingPence)}</strong></div>
  <div><span class="lbl">Currency</span><br><strong>GBP</strong></div>
</div>
<table>
  <thead><tr><th>Date</th><th>Description</th><th class="n">Money in</th><th class="n">Money out</th></tr></thead>
  <tbody>
    ${
      lines.length === 0
        ? `<tr><td colspan="4" style="color:#666">No transactions in this period.</td></tr>`
        : lines
            .map((l, i) => {
              const amount =
                l.inPence !== null ? fmt(l.inPence) : fmt(l.outPence);
              const cell =
                obscureFirstAmount && i === 0
                  ? `<span class="redacted">${amount}</span>`
                  : amount;
              return `<tr>
      <td>${human(l.date)}</td>
      <td>${l.description}</td>
      <td class="n">${l.inPence !== null ? cell : ""}</td>
      <td class="n">${l.outPence !== null ? cell : ""}</td>
    </tr>`;
            })
            .join("\n    ")
    }
  </tbody>
</table>
<div class="foot">
  Specimen document generated for testing the Quibo document pipeline. Specimen Bank is a
  fictional institution and R J Testworth is a fictional account holder. No part of this
  document represents a real account, a real person or a real transaction.
</div>`;

/** A small, self-consistent month of lines. */
const monthLines = (start, seed) => [
  {
    date: new Date(start.getTime() + 4 * 86400000),
    description: "HARWOOD CONSTRUCTION LTD BACS",
    inPence: p(2400 + seed * 50),
    outPence: null,
  },
  {
    date: new Date(start.getTime() + 9 * 86400000),
    description: "TRAVIS PERKINS BUILDERS MERCHANT",
    inPence: null,
    outPence: p(620 + seed * 10),
  },
  {
    date: new Date(start.getTime() + 15 * 86400000),
    description: "SHELL FILLING STATION",
    inPence: null,
    outPence: p(150),
  },
  {
    date: new Date(start.getTime() + 21 * 86400000),
    description: "OWNER DRAWINGS",
    inPence: null,
    outPence: p(1200),
  },
];

const netOf = (lines) =>
  lines.reduce((t, l) => t + (l.inPence ?? 0) - (l.outPence ?? 0), 0);

/** A tax-month period, `n` months after 6 Apr of `year`. */
const period = (year, n) => ({
  start: new Date(Date.UTC(year, 3 + n, 6)),
  end: new Date(Date.UTC(year, 4 + n, 5)),
});

/* ───────────────────────────── the CIS statement ───────────────────────────── */

const cisPage = ({
  index,
  periodEnd,
  grossPence,
  materialsPence,
  liablePence,
  deductedPence,
  ratePercent,
  omitLiable = false,
}) => `<!doctype html>
<meta charset="utf-8">
<style>${SPECIMEN_CSS}</style>
<div class="specimen">SPECIMEN &mdash; TEST DATA<br>NOT A GENUINE HMRC DOCUMENT<br>Generated for Quibo testing</div>
<h1>Payment and deduction statement</h1>
<div class="sub">Construction Industry Scheme &middot; Statement ${index}</div>
<div class="meta">
  <div><span class="lbl">Contractor</span><br><strong>Harwood Construction Ltd</strong></div>
  <div><span class="lbl">Contractor UTR</span><br><strong>3821960475</strong></div>
  <div><span class="lbl">Tax month ending</span><br><strong>${human(periodEnd)}</strong></div>
  <div><span class="lbl">Subcontractor</span><br><strong>R J Testworth t/a Testworth Plumbing</strong></div>
  <div><span class="lbl">Subcontractor UTR</span><br><strong>9174023865</strong></div>
  <div><span class="lbl">National Insurance number</span><br><strong>QQ 12 34 56 C</strong></div>
</div>
<table>
  <tbody>
    <tr><td>Gross amount paid (excluding VAT)</td><td class="n">&pound;${fmt(grossPence)}</td></tr>
    <tr><td>Cost of materials (excluding VAT)</td><td class="n">&pound;${fmt(materialsPence)}</td></tr>
    ${
      omitLiable
        ? ""
        : `<tr><td>Amount liable to deduction</td><td class="n">&pound;${fmt(liablePence)}</td></tr>`
    }
    <tr><td>Rate of deduction</td><td class="n">${ratePercent}%</td></tr>
    <tr><td>Amount deducted</td><td class="n">&pound;${fmt(deductedPence)}</td></tr>
    <tr><td>Net payment made</td><td class="n">&pound;${fmt(grossPence - deductedPence)}</td></tr>
  </tbody>
</table>
<div class="foot">
  Specimen document generated for testing the Quibo document pipeline. Harwood
  Construction Ltd is a fictional contractor and R J Testworth is a fictional
  subcontractor; the tax references above are invented and belong to nobody.
</div>`;

/* ──────────────────────── size padding (after %%EOF) ───────────────────────── */

/**
 * Pad a PDF to an EXACT byte length, keeping it genuinely readable.
 *
 * WHY THE EXACT BYTE COUNT MATTERS: `config/uploads.ts`'s boundary is `>`, so 15,728,640
 * must be ACCEPTED and 15,728,641 REFUSED. Nothing weaker than a byte-exact pair can test
 * that operator, and getting it wrong turns a passing case into a failing one.
 *
 * ⚠️ WHY NOT JUST APPEND JUNK. Bytes after the last `%%EOF` are widely tolerated, but the
 * spec has a reader look for `%%EOF` within the **last 1024 bytes** of the file — so
 * burying it under 15MB of filler produces a file that is fine in a lenient viewer and
 * unreadable in a strict parser. The fixture would then be testing the parser's leniency
 * rather than the size limit, and a failure would look like a size bug.
 *
 * So the filler goes in as a COMMENT (`%…`, legal and ignored anywhere between objects),
 * followed by a fresh `startxref` / `%%EOF` pointing at the ORIGINAL cross-reference
 * offset — the same shape an incremental update takes. `%%EOF` therefore stays in the
 * final bytes, every original object offset is untouched (nothing is inserted *before*
 * them), and the xref the new trailer names is the one already in the file.
 */
const padTo = (buffer, targetBytes) => {
  const original = buffer.toString("latin1");
  const marker = original.lastIndexOf("startxref");
  if (marker === -1) throw new Error("no startxref in the base PDF");
  const xrefOffset = original.slice(marker).match(/startxref\s+(\d+)/)?.[1];
  if (!xrefOffset) throw new Error("could not read the base PDF's xref offset");

  // The trailer we re-append, so %%EOF lands within the last few bytes.
  const trailer = `\nstartxref\n${xrefOffset}\n%%EOF\n`;
  // Keep everything up to and including the original body, minus its own trailer, so the
  // file ends with exactly one startxref/%%EOF pair.
  const body = buffer.subarray(0, marker);

  const overhead = body.length + trailer.length;
  if (overhead > targetBytes) {
    throw new Error(
      `cannot pad down: PDF needs ${overhead} bytes, target ${targetBytes}`,
    );
  }

  // "\n%" opens the comment; the rest is filler the parser skips to end-of-line. Because
  // it is one unbroken line with no CR/LF inside, the comment ends where the trailer's
  // own newline begins.
  const filler = Buffer.alloc(targetBytes - overhead, 0x41); // 'A'
  if (filler.length >= 2) {
    filler[0] = 0x0a; // \n
    filler[1] = 0x25; // %
  }
  return Buffer.concat([body, filler, Buffer.from(trailer, "latin1")]);
};

/* ─────────────────────────────── generate ──────────────────────────────────── */

await mkdir(OUT_DIR, { recursive: true });
for (const sub of [
  "gap-set",
  "overlap-set",
  "wrong-year-set",
  "count-13-bank",
  "count-25-cis",
  "total-over-90mb",
]) {
  await mkdir(join(OUT_DIR, sub), { recursive: true });
}

const browser = await chromium.launch();
const tab = await browser.newPage();

/** Render an HTML string to a PDF buffer. */
const pdf = async (html) => {
  await tab.setContent(html, { waitUntil: "load" });
  return tab.pdf({ format: "A4", printBackground: true });
};

const write = async (name, buffer) => {
  await writeFile(join(OUT_DIR, name), buffer);
  console.log(`  ${name} (${buffer.length} bytes)`);
};

/* --- 1. Size boundary ------------------------------------------------------- */

const base = await pdf(
  bankPage({
    index: "SIZE",
    ...period(2025, 0),
    openingPence: p(5400),
    closingPence: p(5400) + netOf(monthLines(period(2025, 0).start, 0)),
    lines: monthLines(period(2025, 0).start, 0),
  }),
);

await write("size-exact-15728640.pdf", padTo(base, MAX_FILE_BYTES));
record(
  "size-exact-15728640.pdf",
  "any",
  "ACCEPTED",
  "The boundary is `>`, so exactly MAX_STATEMENT_FILE_MB passes. Still a valid, parseable PDF.",
);

await write("size-over-by-1.pdf", padTo(base, MAX_FILE_BYTES + 1));
record(
  "size-over-by-1.pdf",
  "any",
  '400 "Each file must be 15MB or smaller."',
  "One byte over. Pairs with size-exact-15728640.pdf to pin the comparison operator.",
);

/* --- 2. MIME and extension ------------------------------------------------- */

// A minimal DOCX is a ZIP; its magic bytes are PK\x03\x04. The browser reports
// application/vnd.openxmlformats-officedocument.wordprocessingml.document for .docx,
// which is not in ALLOWED_STATEMENT_MIME.
const docxBytes = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from("specimen not-a-statement placeholder", "utf8"),
]);

await write("wrong-type.docx", docxBytes);
record(
  "wrong-type.docx",
  "any",
  '400 "Files must be a PDF, JPG or PNG."',
  "MUST BE DRAG-DROPPED, not picked: `accept` filters the picker dialog only, so the picker would hide it.",
);

await write("renamed-docx-as.pdf", docxBytes);
record(
  "renamed-docx-as.pdf",
  "any",
  "ACCEPTED by the door, then FAILS at parse",
  "MIME is read from `file.type`, which the OS derives from the .pdf extension. There is NO extension check and NO content sniffing, so the door trusts the name. Record the recon_code.",
);

await write("zero-byte.pdf", Buffer.alloc(0));
record(
  "zero-byte.pdf",
  "any",
  "ACCEPTED by the door, then FAILS at parse",
  "0 is not `>` the limit, and empty is not checked. Proves the size guard is one-sided.",
);

/* --- 3. Count and total caps ------------------------------------------------ */

const small = await pdf(
  bankPage({
    index: "BULK",
    ...period(2025, 0),
    openingPence: p(1000),
    closingPence: p(1000),
    lines: [],
  }),
);

for (let i = 1; i <= 13; i += 1) {
  await writeFile(
    join(OUT_DIR, "count-13-bank", `bank-${String(i).padStart(2, "0")}.pdf`),
    small,
  );
}
console.log("  count-13-bank/ (13 files)");
record(
  "count-13-bank/",
  "bank step, or the token page's bank half",
  '400 "Please attach no more than 12 files."',
  "MAX_BANK_STATEMENT_FILES is 12. The same 13 files in the CARD zone give the same message from its own separate 12-cap.",
);

for (let i = 1; i <= 25; i += 1) {
  await writeFile(
    join(OUT_DIR, "count-25-cis", `cis-${String(i).padStart(2, "0")}.pdf`),
    small,
  );
}
console.log("  count-25-cis/ (25 files)");
record(
  "count-25-cis/",
  'the calculator "cis" step, or the token page CIS half',
  '400 "Please attach no more than 24 files."',
  "MAX_STATEMENT_FILES is 24, not 8 — a stale comment in lib/bank-statements/store.ts still says 8.",
);

const fourteenMb = padTo(base, 14 * 1024 * 1024);
for (let i = 1; i <= 7; i += 1) {
  await writeFile(join(OUT_DIR, "total-over-90mb", `big-${i}.pdf`), fourteenMb);
}
console.log("  total-over-90mb/ (7 × 14MB = 98MB)");
record(
  "total-over-90mb/",
  "bank step (the ONLY door that pre-checks the union)",
  '400 "Your files add up to too much — keep the total under 90MB."',
  "7 × 14MB = 98MB > MAX_STATEMENT_TOTAL_MB (90). Each file is individually legal, so only the aggregate check catches it.",
);

/* --- 4. Reconciliation failures -------------------------------------------- */

const m0 = period(2025, 0);
const l0 = monthLines(m0.start, 0);
const trueClosing = p(5400) + netOf(l0);

await write(
  "bank-off-by-1p.pdf",
  await pdf(
    bankPage({
      index: "OFF-BY-1P",
      ...m0,
      openingPence: p(5400),
      closingPence: trueClosing + 1,
      lines: l0,
    }),
  ),
);
record(
  "bank-off-by-1p.pdf",
  "bank step",
  "unreconciled — balance_mismatch, discrepancyPence +1",
  "Reconciliation is ZERO tolerance. One penny is a full failure, and the message names the printed closing balance as £0.01 higher than the lines produce.",
);

await write(
  "bank-missing-opening.pdf",
  await pdf(
    bankPage({
      index: "NO-OPENING",
      ...m0,
      openingPence: p(5400),
      closingPence: trueClosing,
      lines: l0,
      showOpening: false,
    }),
  ),
);
record(
  "bank-missing-opening.pdf",
  "bank step",
  "unreconciled — missing_balances",
  'DELIBERATELY a different code from a mismatch: "cannot reconcile", not "failed" — a photo of a middle page is a user-side problem with a different remedy.',
);

await write(
  "bank-unreadable-line.pdf",
  await pdf(
    bankPage({
      index: "UNREADABLE",
      ...m0,
      openingPence: p(5400),
      closingPence: trueClosing,
      lines: l0,
      obscureFirstAmount: true,
    }),
  ),
);
record(
  "bank-unreadable-line.pdf",
  "bank step",
  "unreconciled — declared_unreadable",
  "THE ARITHMETIC IS CORRECT and it still fails: a non-empty `unreadable[]` fails the gate even when the sums close. An accurate unreadable list is CORRECT model behaviour.",
);

await write(
  "bank-zero-transactions.pdf",
  await pdf(
    bankPage({
      index: "EMPTY",
      ...m0,
      openingPence: p(5400),
      closingPence: p(5400),
      lines: [],
    }),
  ),
);
record(
  "bank-zero-transactions.pdf",
  "bank step",
  "RECONCILES, then categorise refuses 409 no_money_out",
  "There is no zero-length check. opening === closing so the identity holds. The refusal comes one stage later, from a different layer.",
);

/* --- 5. Chain failures ----------------------------------------------------- */

/** Emit a contiguous run of months into `dir`, optionally skipping or repeating one. */
const emitChain = async (dir, year, months) => {
  let opening = p(5400);
  for (const [slot, n] of months.entries()) {
    const per = period(year, n);
    const lines = monthLines(per.start, n);
    const closing = opening + netOf(lines);
    const buf = await pdf(
      bankPage({
        index: slot + 1,
        ...per,
        openingPence: opening,
        closingPence: closing,
        lines,
      }),
    );
    await writeFile(
      join(
        OUT_DIR,
        dir,
        `bank-${String(slot + 1).padStart(2, "0")}-${iso(per.start)}.pdf`,
      ),
      buf,
    );
    opening = closing;
  }
  console.log(`  ${dir}/ (${months.length} files)`);
};

// Months 0, 1, 3 — each statement reconciles, but month 2 is missing.
await emitChain("gap-set", 2025, [0, 1, 3]);
record(
  "gap-set/",
  "bank step",
  "each file reconciles; batch → 409 batch_unchained (period_gap / chain_break)",
  "THE TRAP A TESTER FALLS INTO: every individual file is valid, so only the batch check catches the hole. A missing month yields no questions and no visible error.",
);

// Months 0, 1, 1 — the same month twice, which is what a duplicate upload looks like.
await emitChain("overlap-set", 2025, [0, 1, 1]);
record(
  "overlap-set/",
  "bank step",
  "409 batch_unchained (period_overlap)",
  "There is NO content hash anywhere, so a duplicate is caught only by the chain. Uploading the same PDF twice gives two files that both reconcile.",
);

// A complete, correctly chaining set from the WRONG tax year.
await emitChain("wrong-year-set", 2023, [0, 1, 2]);
record(
  "wrong-year-set/",
  "bank step",
  "PASSES END TO END — and that is the finding",
  "Nothing compares a statement period to the tax year. Only internal continuity is proven, never coverage of the correct year. Test plan §9 finding 3.",
);

/* --- 6. CIS reconciliation ------------------------------------------------- */

const cisBase = {
  index: "CIS",
  periodEnd: new Date(Date.UTC(2025, 4, 5)),
  grossPence: p(3500),
  materialsPence: p(500),
  liablePence: p(3000),
  deductedPence: p(600),
  ratePercent: 20,
};

await write("cis-good.pdf", await pdf(cisPage(cisBase)));
record(
  "cis-good.pdf",
  'the "cis" step or the token page',
  "reconciles",
  "The control. liable = 3500 − 500 = 3000 exactly, and deducted = 3000 × 20% = 600 exactly.",
);

await write(
  "cis-deduction-off-1p.pdf",
  await pdf(cisPage({ ...cisBase, deductedPence: p(600) + 1 })),
);
record(
  "cis-deduction-off-1p.pdf",
  'the "cis" step',
  "RECONCILES",
  "Inside DEDUCTION_ROUNDING_ALLOWANCE_PENCE (1) — the ONLY tolerance anywhere in the parse layer.",
);

await write(
  "cis-deduction-off-2p.pdf",
  await pdf(cisPage({ ...cisBase, deductedPence: p(600) + 2 })),
);
record(
  "cis-deduction-off-2p.pdf",
  'the "cis" step',
  "unreconciled — deduction_mismatch",
  "2p is outside the ±1p allowance. Pairs with the 1p file to pin the tolerance exactly.",
);

await write(
  "cis-liable-mismatch.pdf",
  await pdf(cisPage({ ...cisBase, liablePence: p(3100) })),
);
record(
  "cis-liable-mismatch.pdf",
  'the "cis" step',
  "unreconciled — liable_mismatch",
  "liable must equal gross − materials at ZERO tolerance; only the DEDUCTION identity gets ±1p.",
);

await write(
  "cis-rate-25pc.pdf",
  await pdf(
    cisPage({
      ...cisBase,
      ratePercent: 25,
      deductedPence: p(750),
    }),
  ),
);
record(
  "cis-rate-25pc.pdf",
  'the "cis" step',
  "unreconciled — implausible_rate",
  "25% is not a real CIS rate. The arithmetic is INTERNALLY consistent (3000 × 25% = 750), so only the rate check catches it.",
);

await write(
  "cis-materials-exceed-gross.pdf",
  await pdf(
    cisPage({
      ...cisBase,
      materialsPence: p(4000),
      liablePence: 0,
      deductedPence: 0,
    }),
  ),
);
record(
  "cis-materials-exceed-gross.pdf",
  'the "cis" step',
  "unreconciled — materials_exceed_gross",
  "Checked BEFORE the liable identity, so this code wins over liable_mismatch.",
);

await write(
  "cis-missing-figures.pdf",
  await pdf(cisPage({ ...cisBase, omitLiable: true })),
);
record(
  "cis-missing-figures.pdf",
  'the "cis" step',
  "unreconciled — missing_figures",
  "All five figures are required. Omitting one is distinct from getting one wrong.",
);

/* --- 7. Text-less PDF (expected to WORK) ----------------------------------- */

// Rasterise a statement, then embed the image alone. The result has NO text layer.
await tab.setContent(
  bankPage({
    index: "SCAN",
    ...m0,
    openingPence: p(5400),
    closingPence: trueClosing,
    lines: l0,
  }),
  { waitUntil: "load" },
);
const shot = await tab.screenshot({ fullPage: true });
await tab.setContent(
  `<!doctype html><meta charset="utf-8">
   <style>@page{size:A4;margin:0} body{margin:0} img{width:100%;display:block}</style>
   <img src="data:image/png;base64,${shot.toString("base64")}">`,
  { waitUntil: "load" },
);
await write(
  "scanned-image-only.pdf",
  await tab.pdf({ format: "A4", printBackground: true }),
);
record(
  "scanned-image-only.pdf",
  "any",
  "EXPECTED TO WORK — not a gap",
  "An image-only PDF goes down the `type: document` path and the model renders its pages as images. Photos are a DESIGNED-IN input (image/jpeg and image/png are both allowed). If it fails, expect declared_unreadable, which is correct behaviour.",
);

await browser.close();

/* --- 8. The one fixture that cannot be generated --------------------------- */

const PASSWORD_README = `# password-protected.pdf — make this one by hand

This corpus cannot generate a genuinely encrypted PDF: qpdf is not installed and
Playwright cannot emit one. A file that merely *looks* protected would test nothing, so
none is emitted.

Produce it from any PDF already in this directory:

    # with qpdf (brew install qpdf)
    qpdf --encrypt statement statement 256 -- size-exact-15728640.pdf password-protected.pdf

    # or on macOS, with no install:
    # open any PDF in Preview -> File -> Export as PDF -> Permissions -> set an Open password

## What to expect

NOTHING. There is no code path for this case anywhere in the pipeline: no detection, no
named recon_code, no message, and no customer-facing copy telling people not to do it.

The file passes every guard — MIME is application/pdf, size is fine — is base64'd, sent
to the model, and fails into the GENERIC \`failed\` bucket, indistinguishable on the admin
surface from a network blip or a malformed model response.

**So this is an OBSERVATION, not an assertion.** Record the actual \`recon_code\` and
\`detail\` you get. It matters because banks commonly email statements as
password-protected PDFs keyed on date of birth or postcode, which makes this a likely
first-contact failure. See docs/document-intake-test-plan.md §9 finding 5.
`;

await writeFile(
  join(OUT_DIR, "PASSWORD-PROTECTED-README.md"),
  PASSWORD_README,
  "utf8",
);
console.log("  PASSWORD-PROTECTED-README.md (instructions, not a fixture)");

record(
  "password-protected.pdf",
  "any",
  "OBSERVE — no code path exists",
  "NOT EMITTED: see PASSWORD-PROTECTED-README.md for the qpdf/Preview one-liner. Record whatever recon_code you actually get.",
);

/* ─────────────────────────────── manifest ──────────────────────────────────── */

await writeFile(
  join(OUT_DIR, "manifest.json"),
  `${JSON.stringify(
    {
      generatedBy: "scripts/gen-intake-fixtures.mjs",
      testPlan: "docs/document-intake-test-plan.md",
      maxFileBytes: MAX_FILE_BYTES,
      warning:
        "FICTIONAL SPECIMEN DATA. Every page is watermarked. Never usable as a real claim.",
      fixtures: manifest,
    },
    null,
    2,
  )}\n`,
  "utf8",
);

console.log(`
${manifest.length} fixture entries written to ${OUT_DIR}
  manifest.json holds each file's door and expected outcome.

⚠️  Two entries are OBSERVATIONS, not assertions — the pipeline has no code path for
    either, so nothing in this repo predicts what they return:
      · password-protected.pdf   (not emitted — see PASSWORD-PROTECTED-README.md)
      · scanned-image-only.pdf   (expected to WORK; photos are designed in)

⚠️  wrong-year-set/ is expected to PASS END TO END. That is the finding, not a bug in
    the fixture: nothing compares a statement's period to the tax year.
`);
