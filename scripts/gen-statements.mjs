/**
 * Generate a chaining, self-reconciling set of SPECIMEN bank statements for the
 * production-rehearsal document pass (docs/production-rehearsal.md §8).
 *
 * WHY THIS EXISTS: the parse → chain → categorise pipeline refuses anything that
 * does not add up. `reconcileBankStatement` runs at ZERO tolerance
 * (opening + Σ in − Σ out === closing, exact pence) and `reconcileBankBatch`
 * additionally requires each statement's closing balance to BE the next one's
 * opening balance with no calendar gap. Hand-written test statements essentially
 * never satisfy both, so the batch lands as `unreconciled` and the customer is
 * told there is nothing to ask — with no visible error. This script does the
 * arithmetic in pence and derives every balance, so the set cannot drift.
 *
 * Output: 12 monthly PDFs covering tax year 2025/26 (6 Apr 2025 → 5 Apr 2026),
 * plus expected.json (what a correct parse should return) for verification.
 *
 * ⚠️ IF YOU CHANGE THE MONEY STORY BELOW, copy the emitted expected.json over
 * test/fixtures/specimen-bank-statements.expected.json — that fixture is what
 * gen-statements.verify.test.ts checks by default, and the two silently drift
 * otherwise. The script prints the reminder when it finishes.
 *
 * The bank and the account holder are FICTIONAL and every page is watermarked as
 * specimen test data — these must never be passable as a genuine bank document.
 * Merchant narratives are real trade suppliers on purpose: the categorise step is
 * a language model reading narratives, so made-up merchants would not exercise it.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const OUT_DIR =
  process.argv[2] ??
  join(process.env.HOME, "Downloads", "quibo-rehearsal-statements");

/* ─────────────────────────────── money helpers ─────────────────────────────── */

/** Pence from pounds, rounded to the nearest penny — never a float in output. */
const p = (pounds) => Math.round(pounds * 100);
/** Pence → "1,234.56", the format the parser's amount reader expects. */
const fmt = (pence) =>
  (pence / 100).toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/* ─────────────────────────────── the tax year ─────────────────────────────── */

/**
 * Twelve statement periods, 6th to 5th. Chosen so each period starts the day
 * after the previous ends: `reconcileBankBatch` allows a gap of 0 or 1 day and
 * calls anything else a `period_gap` (or `period_overlap`).
 */
const PERIODS = Array.from({ length: 12 }, (_, i) => {
  const start = new Date(Date.UTC(2025, 3 + i, 6));
  const end = new Date(Date.UTC(2025, 4 + i, 5));
  return { start, end };
});

const iso = (d) => d.toISOString().slice(0, 10);
const human = (d) =>
  d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
/** A date `day` days into the period, clamped inside it. */
const dayIn = (period, offset) => {
  const d = new Date(period.start.getTime() + offset * 86400000);
  return d > period.end ? period.end : d;
};

/* ───────────────────────────── the money story ─────────────────────────────── */

/**
 * Turnover £42,000 with £8,400 CIS deducted (the figures docs/production-rehearsal.md
 * §5 step 2 tells you to type), so the bank only ever sees the NET £33,600. Split
 * unevenly across the year because a subbie's month is never identical.
 */
const NET_RECEIPTS = [
  2650, 3100, 2400, 2950, 2800, 3250, 2500, 2900, 2750, 3050, 2600, 2650,
]; // sums to 33,600

/**
 * Money out, per month, by merchant. Sized deliberately so BOTH ratio rules in
 * config/second-check.ts fire — seeing the flag screen is the point of the
 * document pass:
 *   · Travis Perkins totals £7,860 > £5,000  ⇒ `single_claim_large`
 *   · allowable claims total ~£13,626 = 32.4% of £42,000 > 30%  ⇒ `expense_ratio_high`
 * Materials claimed (£7,860) deliberately EXCEEDS the £5,000 of CIS materials you
 * declare, so `materials_claimed_low` stays quiet and the other two are what you see.
 */
const MONTHLY_SPEND = [
  // [narrative, £ per month] — a 12-length array means "varies by month"
  [
    "TRAVIS PERKINS BUILDERS MERCHANT",
    [720, 540, 610, 780, 650, 590, 700, 620, 560, 810, 640, 640],
  ],
  [
    "SHELL FILLING STATION",
    [155, 148, 162, 150, 158, 145, 160, 152, 149, 168, 156, 157],
  ],
  [
    "SCREWFIX DIRECT LTD",
    [210, 185, 195, 230, 175, 200, 190, 205, 180, 220, 175, 175],
  ],
  ["VODAFONE LTD MOBILE", [38, 38, 38, 38, 38, 38, 38, 38, 38, 38, 38, 38]],
  [
    "TESCO STORES 3241",
    [225, 210, 235, 220, 205, 230, 215, 240, 200, 225, 215, 220],
  ],
  [
    "OWNER DRAWINGS",
    [1200, 1200, 1200, 1200, 1200, 1200, 1200, 1200, 1200, 1200, 1200, 1200],
  ],
];

/** One-off lines, keyed by month index. */
const ONE_OFFS = {
  0: [["ARCO SAFETY WORKWEAR", 138]],
  2: [
    ["GREGGS PLC", 34],
    ["ARCO SAFETY WORKWEAR", 117],
  ],
  4: [["PARKING FINE PCN 88213041", 70]],
  5: [["GREGGS PLC", 41]],
  6: [["ABLM ACCOUNTANTS LTD", 540]],
  8: [
    ["ARCO SAFETY WORKWEAR", 117],
    ["GREGGS PLC", 38],
  ],
  9: [["HMRC SELF ASSESSMENT", 1200]],
  10: [
    ["GREGGS PLC", 44],
    ["SUBWAY BRISTOL", 41],
  ],
};

const OPENING_BALANCE_PENCE = p(5400);

/* ───────────────────────────── build the statements ─────────────────────────── */

const statements = [];
let opening = OPENING_BALANCE_PENCE;

PERIODS.forEach((period, month) => {
  const lines = [];

  // Money in: one contractor payment mid-period, described the way a CIS
  // contractor's bank transfer actually reads.
  lines.push({
    date: dayIn(period, 8),
    description: `BACS CREDIT HARWOOD CONSTRUCTION LTD SUBCONTRACT ${month + 1}`,
    inPence: p(NET_RECEIPTS[month]),
    outPence: null,
  });

  // Recurring money out, spread across the period so dates look natural.
  MONTHLY_SPEND.forEach(([narrative, amounts], i) => {
    const pounds = Array.isArray(amounts) ? amounts[month] : amounts;
    lines.push({
      date: dayIn(period, 3 + i * 4),
      description: narrative,
      inPence: null,
      outPence: p(pounds),
    });
  });

  for (const [narrative, pounds] of ONE_OFFS[month] ?? []) {
    lines.push({
      date: dayIn(period, 20),
      description: narrative,
      inPence: null,
      outPence: p(pounds),
    });
  }

  lines.sort((a, b) => a.date - b.date);

  const totalIn = lines.reduce((s, l) => s + (l.inPence ?? 0), 0);
  const totalOut = lines.reduce((s, l) => s + (l.outPence ?? 0), 0);
  // DERIVED, never asserted — this is the identity reconcileBankStatement checks.
  const closing = opening + totalIn - totalOut;

  statements.push({
    index: month + 1,
    periodStart: iso(period.start),
    periodEnd: iso(period.end),
    openingBalancePence: opening,
    closingBalancePence: closing,
    totalInPence: totalIn,
    totalOutPence: totalOut,
    lines,
  });

  opening = closing; // the chain: this closing IS next month's opening
});

/* ──────────────────────────── self-check the arithmetic ─────────────────────── */

const problems = [];
statements.forEach((s, i) => {
  if (
    s.openingBalancePence + s.totalInPence - s.totalOutPence !==
    s.closingBalancePence
  )
    problems.push(`statement ${s.index}: does not reconcile`);
  if (s.closingBalancePence < 0)
    problems.push(`statement ${s.index}: overdrawn`);
  if (i > 0) {
    const prev = statements[i - 1];
    if (prev.closingBalancePence !== s.openingBalancePence)
      problems.push(`statement ${s.index}: chain break`);
    const gap =
      (Date.parse(s.periodStart) - Date.parse(prev.periodEnd)) / 86400000;
    if (gap > 1 || gap < 0) problems.push(`statement ${s.index}: gap ${gap}d`);
  }
});
if (problems.length) {
  console.error(
    `REFUSING TO WRITE — arithmetic is wrong:\n${problems.join("\n")}`,
  );
  process.exit(1);
}

/* ─────────────────────────────────── render ─────────────────────────────────── */

/**
 * A UK statement prints money in and money out as two LABELLED COLUMNS, and the
 * parser prompt leans on exactly that ("Put the figure in the field matching the
 * column it is printed in"). So the two columns are the one layout detail that
 * must not be simplified away.
 */
const page = (s) => `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Helvetica Neue", Arial, sans-serif; font-size: 9.5pt; color: #111; margin: 0; }
  .bank { font-size: 17pt; font-weight: 700; letter-spacing: -.4pt; }
  .sub { font-size: 8pt; color: #555; margin-top: 1mm; }
  .specimen { float: right; text-align: right; font-size: 7.5pt; color: #b00; font-weight: 700;
              border: 1.2pt solid #b00; padding: 2mm 3mm; line-height: 1.35; }
  hr { border: 0; border-top: 1.2pt solid #111; margin: 4mm 0; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 2mm 6mm; margin-bottom: 5mm; }
  .meta div { font-size: 9pt; }
  .lbl { color: #555; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: .5pt;
       color: #333; border-bottom: 1pt solid #111; padding: 2mm 1.5mm; }
  td { padding: 1.6mm 1.5mm; border-bottom: .4pt solid #ddd; vertical-align: top; }
  .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tfoot td { border-top: 1pt solid #111; border-bottom: 0; font-weight: 700; padding-top: 2.5mm; }
  .bal { margin-top: 5mm; border: 1pt solid #111; padding: 3mm; display: grid;
         grid-template-columns: 1fr auto; gap: 1.5mm 4mm; font-size: 9.5pt; }
  .bal .k { color: #333; }
  .bal .v { text-align: right; font-variant-numeric: tabular-nums; font-weight: 700; }
  footer { margin-top: 6mm; font-size: 7pt; color: #777; line-height: 1.5; }
</style></head><body>
  <div class="specimen">SPECIMEN &mdash; TEST DATA<br>NOT A GENUINE BANK STATEMENT<br>Generated for Quibo testing</div>
  <div class="bank">Northbrook Bank</div>
  <div class="sub">Business Current Account &middot; Statement ${s.index} of 12</div>
  <hr>
  <div class="meta">
    <div><span class="lbl">Account name</span><br><strong>R J TESTWORTH T/A TESTWORTH PLUMBING</strong></div>
    <div><span class="lbl">Account number</span><br><strong>&bull;&bull;&bull;&bull; 4417</strong></div>
    <div><span class="lbl">Statement period</span><br><strong>${human(new Date(s.periodStart))} to ${human(new Date(s.periodEnd))}</strong></div>
    <div><span class="lbl">Sort code</span><br><strong>&bull;&bull;&ndash;&bull;&bull;&ndash;&bull;&bull;</strong></div>
  </div>
  <table>
    <thead><tr>
      <th style="width:22mm">Date</th><th>Description</th>
      <th class="r" style="width:26mm">Money in</th>
      <th class="r" style="width:26mm">Money out</th>
    </tr></thead>
    <tbody>
      <tr><td>${human(new Date(s.periodStart))}</td><td><em>Opening balance</em></td><td class="r"></td><td class="r"></td></tr>
      ${s.lines
        .map(
          (l) => `<tr><td>${human(l.date)}</td><td>${l.description}</td>
        <td class="r">${l.inPence === null ? "" : fmt(l.inPence)}</td>
        <td class="r">${l.outPence === null ? "" : fmt(l.outPence)}</td></tr>`,
        )
        .join("\n      ")}
    </tbody>
    <tfoot><tr><td colspan="2">Totals</td>
      <td class="r">${fmt(s.totalInPence)}</td>
      <td class="r">${fmt(s.totalOutPence)}</td></tr></tfoot>
  </table>
  <div class="bal">
    <div class="k">Opening balance ${human(new Date(s.periodStart))}</div><div class="v">&pound;${fmt(s.openingBalancePence)}</div>
    <div class="k">Total paid in</div><div class="v">&pound;${fmt(s.totalInPence)}</div>
    <div class="k">Total paid out</div><div class="v">&pound;${fmt(s.totalOutPence)}</div>
    <div class="k">Closing balance ${human(new Date(s.periodEnd))}</div><div class="v">&pound;${fmt(s.closingBalancePence)}</div>
  </div>
  <footer>
    Specimen document generated for testing the Quibo document pipeline. Northbrook Bank is a
    fictional institution and R J Testworth is a fictional account holder. No part of this
    document represents a real account, a real person or a real transaction.
  </footer>
</body></html>`;

await mkdir(OUT_DIR, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext();
for (const s of statements) {
  const tab = await ctx.newPage();
  await tab.setContent(page(s), { waitUntil: "load" });
  const name = `statement-${String(s.index).padStart(2, "0")}-${s.periodStart}-to-${s.periodEnd}.pdf`;
  await tab.pdf({
    path: join(OUT_DIR, name),
    format: "A4",
    printBackground: true,
  });
  await tab.close();
  console.log(
    `${name}  in ${fmt(s.totalInPence).padStart(9)}  out ${fmt(s.totalOutPence).padStart(9)}  close ${fmt(s.closingBalancePence).padStart(9)}`,
  );
}
await browser.close();

// What a correct parse should return, so a bad parse can be told from a bad file.
await writeFile(
  join(OUT_DIR, "expected.json"),
  `${JSON.stringify(
    statements.map((s) => ({
      periodStart: s.periodStart,
      periodEnd: s.periodEnd,
      openingBalancePence: s.openingBalancePence,
      closingBalancePence: s.closingBalancePence,
      transactions: s.lines.map((l) => ({
        date: iso(l.date),
        description: l.description,
        moneyInPence: l.inPence,
        moneyOutPence: l.outPence,
      })),
      unreadable: [],
    })),
    null,
    2,
  )}\n`,
);

const totalOut = statements.reduce((s, x) => s + x.totalOutPence, 0);
const totalIn = statements.reduce((s, x) => s + x.totalInPence, 0);
console.log(
  `\n12 files → ${OUT_DIR}\n` +
    `money in  £${fmt(totalIn)}   money out £${fmt(totalOut)}\n` +
    `opening   £${fmt(OPENING_BALANCE_PENCE)}   closing   £${fmt(statements.at(-1).closingBalancePence)}\n\n` +
    "If you changed the money story, copy expected.json over\n" +
    "test/fixtures/specimen-bank-statements.expected.json — the verify test reads\n" +
    "that fixture by default, and the two drift silently otherwise.",
);
