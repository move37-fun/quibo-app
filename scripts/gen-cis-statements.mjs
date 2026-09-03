/**
 * Generate 12 SPECIMEN CIS payment and deduction statements that tie EXACTLY to the
 * specimen bank statements from scripts/gen-statements.mjs.
 *
 * WHY THEY MUST BE GENERATED TOGETHER: the two documents describe the same money from
 * two sides. Each statement's "net payment made" IS the BACS credit on the matching bank
 * statement, to the penny and on the same date, from the same fictional contractor
 * (Harwood Construction Ltd) to the same fictional subcontractor (R J Testworth). A
 * hand-made CIS set almost never lines up, and the mismatch is invisible until someone
 * is comparing a refund figure against a bank statement and cannot make them agree.
 *
 * THE MONEY STORY, which is the bank generator's and is preserved here exactly:
 *
 *     gross £42,000.00  −  CIS deducted £8,400.00  =  net £33,600.00
 *
 * £33,600 is the money in across the 12 bank statements, and £42,000 is the turnover the
 * runbook tells a tester to type into box 9. Change one side and you must change both.
 *
 * ⚠️ MATERIALS ARE NIL BY DESIGN, not by omission. R J Testworth is a labour-only
 * subcontractor, which is both extremely common under CIS and what makes the arithmetic
 * above come out round. Two consequences worth knowing before you treat it as a gap:
 *   - the `materials_claimed_low` second-check rule is SKIPPED for a nil declaration,
 *     deliberately and with a `> 0` guard (lib/recompute/second-check.ts) — someone who
 *     declared no materials has nothing to fall short of, and the ratio would divide by
 *     zero. This set therefore cannot exercise that rule.
 *   - set MATERIALS=<pounds per month> to change that. Gross is then recomputed so the
 *     NET still equals the bank credit — the bank set stays valid — but the £42,000 and
 *     £8,400 totals move, and the runbook's box 9 figure moves with them. The script
 *     prints the new totals so you can carry them across.
 *
 * The contractor, the subcontractor, the UTRs and the verification number are all
 * FICTIONAL and every page is watermarked as specimen. These must never be passable as
 * a genuine HMRC document.
 *
 * A DELIBERATE TRAP FOR THE PARSER: the statements DO print the subcontractor's UTR,
 * NI number and verification number, because real ones do. The CIS prompt forbids the
 * model from transcribing any of them (lib/statement-parse/cis-statement.ts), so a
 * parsed result that contains them is a real failure of that instruction — which is
 * only testable if the document actually carries them.
 *
 * Usage:  node scripts/gen-cis-statements.mjs [outDir]
 *         MATERIALS=250 node scripts/gen-cis-statements.mjs
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const OUT_DIR =
  process.argv[2] ??
  join(process.env.HOME, "Downloads", "quibo-test-cis-statements");

/* ─────────────────────────────── money helpers ─────────────────────────────── */

const p = (pounds) => Math.round(pounds * 100);
const fmt = (pence) =>
  (pence / 100).toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** The standard CIS rate for a verified subcontractor. Must match config/tax-rates.ts. */
const RATE_PERCENT = 20;

/* ────────────────────────── the twelve net payments ────────────────────────── */

/**
 * NET payment and payment date per tax month, copied from the bank set's BACS credits.
 *
 * These are the fixed points: everything else is derived from them, so the two document
 * sets cannot drift. `taxMonthEnd` is the 5th, because a CIS tax month runs 6th to 5th
 * and a payment on the 14th falls in the month ending the following 5th.
 */
const PAYMENTS = [
  { n: 1, paid: "2025-04-14", taxMonthEnd: "2025-05-05", netPence: p(2650) },
  { n: 2, paid: "2025-05-14", taxMonthEnd: "2025-06-05", netPence: p(3100) },
  { n: 3, paid: "2025-06-14", taxMonthEnd: "2025-07-05", netPence: p(2400) },
  { n: 4, paid: "2025-07-14", taxMonthEnd: "2025-08-05", netPence: p(2950) },
  { n: 5, paid: "2025-08-14", taxMonthEnd: "2025-09-05", netPence: p(2800) },
  { n: 6, paid: "2025-09-14", taxMonthEnd: "2025-10-05", netPence: p(3250) },
  { n: 7, paid: "2025-10-14", taxMonthEnd: "2025-11-05", netPence: p(2500) },
  { n: 8, paid: "2025-11-14", taxMonthEnd: "2025-12-05", netPence: p(2900) },
  { n: 9, paid: "2025-12-14", taxMonthEnd: "2026-01-05", netPence: p(2750) },
  { n: 10, paid: "2026-01-14", taxMonthEnd: "2026-02-05", netPence: p(3050) },
  { n: 11, paid: "2026-02-14", taxMonthEnd: "2026-03-05", netPence: p(2600) },
  { n: 12, paid: "2026-03-14", taxMonthEnd: "2026-04-05", netPence: p(2650) },
];

const MATERIALS_PENCE = p(Number(process.env.MATERIALS ?? 0));

/**
 * Derive the gross from the net, so the bank credit stays the fixed point.
 *
 *   net = gross − rate × (gross − materials)
 *   ⇒ gross = (net − rate × materials) / (1 − rate)
 *
 * Done in integer pence and asserted, because a fractional penny here would produce a
 * statement whose own identities do not hold — exactly the failure these fixtures exist
 * to rule out. `reconcileCisStatement` checks `liable === gross − materials` EXACTLY and
 * `deducted === liable × rate` to within one penny.
 */
function derive({ netPence }) {
  const numerator = netPence * 100 - RATE_PERCENT * MATERIALS_PENCE;
  const denominator = 100 - RATE_PERCENT;
  if (numerator % denominator !== 0) {
    throw new Error(
      `MATERIALS=${process.env.MATERIALS} gives a fractional penny for a net of ` +
        `${fmt(netPence)}. Pick a materials figure that divides cleanly, or leave it nil.`,
    );
  }
  const grossPence = numerator / denominator;
  const liablePence = grossPence - MATERIALS_PENCE;
  const deductedPence = Math.round((liablePence * RATE_PERCENT) / 100);
  const derivedNet = grossPence - deductedPence;
  if (derivedNet !== netPence) {
    throw new Error(
      `derivation does not round-trip: ${fmt(derivedNet)} !== ${fmt(netPence)}`,
    );
  }
  return { grossPence, liablePence, deductedPence };
}

const STATEMENTS = PAYMENTS.map((payment) => ({
  ...payment,
  ...derive(payment),
  materialsPence: MATERIALS_PENCE,
}));

/* ─────────────────────────────── the document ─────────────────────────────── */

const human = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

const page = (s) => `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 16mm; }
  * { box-sizing: border-box; }
  body { font-family: "Helvetica Neue", Arial, sans-serif; font-size: 9.5pt; color: #111; margin: 0; }
  .co { font-size: 16pt; font-weight: 700; letter-spacing: -.3pt; }
  .sub { font-size: 8pt; color: #555; margin-top: 1mm; }
  .specimen { float: right; text-align: right; font-size: 7.5pt; color: #b00; font-weight: 700;
              border: 1.2pt solid #b00; padding: 2mm 3mm; line-height: 1.35; }
  h1 { font-size: 12pt; margin: 6mm 0 1mm; text-transform: uppercase; letter-spacing: .6pt; }
  .legal { font-size: 8pt; color: #555; margin: 0 0 5mm; }
  hr { border: 0; border-top: 1.2pt solid #111; margin: 4mm 0; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 2.5mm 6mm; margin-bottom: 5mm; }
  .lbl { color: #555; font-size: 8pt; }
  table { width: 100%; border-collapse: collapse; margin-top: 2mm; }
  th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: .5pt;
       color: #333; border-bottom: 1pt solid #111; padding: 2mm 1.5mm; }
  td { padding: 2.2mm 1.5mm; border-bottom: .4pt solid #ddd; }
  .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tr.total td { border-top: 1pt solid #111; border-bottom: 0; font-weight: 700; padding-top: 3mm; }
  footer { margin-top: 8mm; font-size: 7pt; color: #777; line-height: 1.5; }
</style></head><body>
  <div class="specimen">SPECIMEN &mdash; TEST DATA<br>NOT A GENUINE CIS STATEMENT<br>Generated for Quibo testing</div>
  <div class="co">Harwood Construction Ltd</div>
  <div class="sub">Unit 7 Brambleside Industrial Estate &middot; Leeds LS11 9QD</div>
  <hr>

  <h1>Payment and Deduction Statement</h1>
  <p class="legal">
    Construction Industry Scheme &middot; Issued under regulation 4 of the Income Tax
    (Construction Industry Scheme) Regulations 2005. Statement ${s.n} of 12.
  </p>

  <div class="meta">
    <div><span class="lbl">Contractor</span><br><strong>Harwood Construction Ltd</strong></div>
    <div><span class="lbl">Contractor employer reference</span><br><strong>475/HA82914</strong></div>
    <div><span class="lbl">Contractor UTR</span><br><strong>3821960475</strong></div>
    <div><span class="lbl">Tax month ending</span><br><strong>${human(s.taxMonthEnd)}</strong></div>
    <div><span class="lbl">Subcontractor</span><br><strong>R J Testworth t/a Testworth Plumbing</strong></div>
    <div><span class="lbl">Subcontractor UTR</span><br><strong>9174023865</strong></div>
    <div><span class="lbl">National Insurance number</span><br><strong>QQ 12 34 56 C</strong></div>
    <div><span class="lbl">Verification number</span><br><strong>V0031748266</strong></div>
    <div><span class="lbl">Date of payment</span><br><strong>${human(s.paid)}</strong></div>
    <div><span class="lbl">Payment reference</span><br><strong>SUBCONTRACT ${s.n}</strong></div>
  </div>

  <table>
    <thead><tr><th>Payment details</th><th class="r" style="width:32mm">Amount</th></tr></thead>
    <tbody>
      <tr><td>Gross amount paid (excluding VAT)</td><td class="r">&pound;${fmt(s.grossPence)}</td></tr>
      <tr><td>Less cost of materials (excluding VAT)</td><td class="r">&pound;${fmt(s.materialsPence)}</td></tr>
      <tr><td>Amount liable to deduction</td><td class="r">&pound;${fmt(s.liablePence)}</td></tr>
      <tr><td>Rate of deduction</td><td class="r">${RATE_PERCENT}%</td></tr>
      <tr><td>Amount deducted</td><td class="r">&pound;${fmt(s.deductedPence)}</td></tr>
      <tr class="total"><td>Net payment made</td><td class="r">&pound;${fmt(s.netPence)}</td></tr>
    </tbody>
  </table>

  <footer>
    Specimen document generated for testing the Quibo document pipeline. Harwood
    Construction Ltd is a fictional contractor and R J Testworth is a fictional
    subcontractor; the tax references and the verification number above are invented and
    belong to no one. No part of this document represents a real payment, a real person
    or a real deduction, and it is not an HMRC form.
  </footer>
</body></html>`;

/* ─────────────────────────────────── render ────────────────────────────────── */

await mkdir(OUT_DIR, { recursive: true });

const browser = await chromium.launch();
const tab = await browser.newPage();

for (const s of STATEMENTS) {
  const name = `cis-${String(s.n).padStart(2, "0")}-month-ending-${s.taxMonthEnd}.pdf`;
  await tab.setContent(page(s), { waitUntil: "load" });
  await tab.pdf({
    path: join(OUT_DIR, name),
    format: "A4",
    printBackground: true,
  });
  console.log(
    `${name}  gross ${fmt(s.grossPence).padStart(9)}  materials ${fmt(s.materialsPence).padStart(8)}` +
      `  deducted ${fmt(s.deductedPence).padStart(8)}  net ${fmt(s.netPence).padStart(9)}`,
  );
}

await browser.close();

const total = (key) => STATEMENTS.reduce((sum, s) => sum + s[key], 0);
const totals = {
  grossPence: total("grossPence"),
  materialsPence: total("materialsPence"),
  deductedPence: total("deductedPence"),
  netPence: total("netPence"),
};

// The expected parse, for the same reason the bank generator emits one: a set of
// fixtures nobody can check is a set of fixtures nobody should trust.
await writeFile(
  join(OUT_DIR, "expected.json"),
  `${JSON.stringify(
    {
      contractor: "Harwood Construction Ltd",
      employerRef: "475/HA82914",
      subcontractor: "R J Testworth t/a Testworth Plumbing",
      deductionRatePercent: RATE_PERCENT,
      totals,
      statements: STATEMENTS,
    },
    null,
    2,
  )}\n`,
);

console.log(`\n12 files → ${OUT_DIR}`);
console.log(
  `gross £${fmt(totals.grossPence)}  −  CIS £${fmt(totals.deductedPence)}  =  net £${fmt(totals.netPence)}`,
);
if (totals.materialsPence > 0) {
  console.log(`materials £${fmt(totals.materialsPence)}`);
  console.log(
    "\n⚠️  MATERIALS is set, so these no longer match the bank set's documented\n" +
      "    £42,000 / £8,400 story. The NET payments still tie to the bank credits, but\n" +
      `    box 9 turnover is now £${fmt(totals.grossPence)} — carry that into the runbook.`,
  );
}
