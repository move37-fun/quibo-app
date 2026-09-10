/**
 * Generate a chaining, self-reconciling set of SPECIMEN CREDIT-CARD statements — the
 * third document family, and the one that had no generator.
 *
 * WHY THIS EXISTS: `reconcileCardStatement` runs at ZERO tolerance
 * (previous + Σ purchases − Σ payments === new, exact pence) and `reconcileCardBatch`
 * additionally requires each statement's new balance to BE the next one's previous
 * balance with no calendar gap. A hand-written set essentially never satisfies both, so
 * the batch lands `unreconciled` and the customer is told there is nothing to ask — with
 * no visible error. This script derives every balance in pence so the set cannot drift.
 *
 * ⚠️ A CREDIT-CARD STATEMENT'S IDENTITY IS INVERTED AGAINST A BANK STATEMENT'S, and
 * mapping one onto the other's field names still reconciles. A bank closes on
 * `opening + moneyIn − moneyOut = closing`; a card closes on
 * `previous + purchases − payments = new`. Read a card's two columns as moneyIn/moneyOut
 * and the arithmetic STILL BALANCES — while recording every material and fuel purchase as
 * INCOME and the card bill payment as the EXPENSE. That is the defect
 * `ParsedCardTransaction`'s distinct field names (`purchasePence` /
 * `paymentOrCreditPence`) exist to make a type error rather than a convention to remember.
 * This generator therefore prints the columns as "Purchases" and "Payments / credits",
 * never "Money in" / "Money out".
 *
 * Output: 12 monthly PDFs covering tax year 2025/26 (6 Apr 2025 → 5 Apr 2026), plus
 * expected.json (what a correct parse should return) for verification.
 *
 * ⚠️ IF YOU CHANGE THE MONEY STORY BELOW, copy the emitted expected.json over
 * test/fixtures/specimen-card-statements.expected.json — that fixture is what
 * gen-card-statements.verify.test.ts checks by default, and the two silently drift
 * otherwise. The script prints the reminder when it finishes.
 *
 * The issuer and the cardholder are FICTIONAL and every page is watermarked as specimen
 * test data — these must never be passable as a genuine card statement. Merchant
 * narratives are real trade suppliers on purpose: the categorise step is a language model
 * reading narratives, so made-up merchants would not exercise it.
 *
 * ⚠️ THE CARD BILL PAYMENT IS THE POINT OF THE `paymentOrCredit` COLUMN. Each statement
 * carries one "PAYMENT RECEIVED — THANK YOU" line, which is the cardholder settling the
 * bill from the bank account. It is NEVER an expense: the expense was the purchase, and
 * counting the settlement too would double-count the whole card. `matchCardBillPayment`
 * is what catches it, and this set is what exercises that.
 *
 * Usage:  node scripts/gen-card-statements.mjs [outDir]
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const OUT_DIR =
  process.argv[2] ??
  join(process.env.HOME, "Downloads", "quibo-test-card-statements");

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
 * Twelve statement periods, 6th to 5th, matching the bank and CIS sets so all three
 * families describe the same twelve months. `reconcileCardBatch` allows a gap of 0 or 1
 * day and calls anything else a `period_gap` (or `period_overlap`).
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
 * The card carries the trade purchases a subbie puts on credit rather than debit —
 * deliberately DIFFERENT merchants from the bank set, so a batch containing both does not
 * look like a duplicate of one statement. Sized so the card's own contribution is
 * material but does not on its own cross a second-check threshold: the rules read the
 * combined claim, and making the card alone trip them would hide which family caused it.
 */
const MONTHLY_PURCHASES = [
  [
    "TOOLSTATION LTD 0412",
    [186, 142, 205, 168, 154, 197, 173, 149, 211, 165, 158, 182],
  ],
  [
    "BP FUEL CARD BRISTOL",
    [96, 104, 88, 112, 99, 107, 91, 103, 95, 110, 98, 97],
  ],
  [
    "CITY PLUMBING SUPPLIES",
    [148, 132, 176, 141, 159, 137, 168, 145, 152, 171, 139, 152],
  ],
];

/** One-off card lines, keyed by month index. */
const ONE_OFFS = {
  1: [["PREMIER INN BIRMINGHAM", 82]],
  3: [["SCREWFIX DIRECT LTD", 64]],
  5: [["PREMIER INN LEEDS", 76]],
  7: [["HALFORDS AUTOCENTRE", 214]],
  9: [["TRAVELODGE MANCHESTER", 69]],
  10: [["ARCO SAFETY WORKWEAR", 58]],
};

const OPENING_BALANCE_PENCE = p(340);

/* ───────────────────────── build the statements ────────────────────────────── */

const statements = [];
let previous = OPENING_BALANCE_PENCE;

PERIODS.forEach((period, month) => {
  const lines = [];

  // Purchases first, spread across the period so no two lines share a date.
  MONTHLY_PURCHASES.forEach(([narrative, amounts], i) => {
    lines.push({
      date: dayIn(period, 3 + i * 4),
      description: narrative,
      purchasePence: p(amounts[month]),
      paymentPence: null,
    });
  });

  (ONE_OFFS[month] ?? []).forEach(([narrative, pounds], i) => {
    lines.push({
      date: dayIn(period, 18 + i * 2),
      description: narrative,
      purchasePence: p(pounds),
      paymentPence: null,
    });
  });

  const purchasesPence = lines.reduce((t, l) => t + (l.purchasePence ?? 0), 0);

  /**
   * The bill payment settles the PREVIOUS balance in full — the behaviour of a subbie on
   * a direct debit, and the shape that makes `new balance` equal this month's purchases.
   * Derived, never chosen: `new = previous + purchases − payment`, and with
   * `payment === previous` that is exactly `purchases`. The identity closes by
   * construction, so the set cannot drift.
   */
  const paymentPence = previous;
  lines.push({
    date: dayIn(period, 25),
    description: "PAYMENT RECEIVED - THANK YOU",
    purchasePence: null,
    paymentPence,
  });

  const newBalance = previous + purchasesPence - paymentPence;

  statements.push({
    index: month + 1,
    period,
    previousBalancePence: previous,
    newBalancePence: newBalance,
    purchasesPence,
    paymentsPence: paymentPence,
    lines: lines.sort((a, b) => a.date - b.date),
  });

  previous = newBalance;
});

/* ─────────────────────────────── render ────────────────────────────────────── */

const CARD_LABEL = "Specimen Card Services Platinum";
const CARD_LAST4 = "8842";

const page = (s) => `<!doctype html>
<meta charset="utf-8">
<style>
  @page { size: A4; margin: 14mm; }
  body { font: 11px/1.45 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #111; }
  .specimen {
    position: fixed; inset: 0; display: flex; align-items: center;
    justify-content: center; transform: rotate(-24deg); font-size: 46px;
    font-weight: 800; color: rgba(200,0,0,.12); text-align: center;
    line-height: 1.3; pointer-events: none;
  }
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
  tfoot td { font-weight: 700; border-top: 1px solid #bbb; border-bottom: none; }
  .foot { margin-top: 16px; color: #666; font-size: 9px; line-height: 1.5; }
</style>
<div class="specimen">SPECIMEN &mdash; TEST DATA<br>NOT A GENUINE CARD STATEMENT<br>Generated for Quibo testing</div>

<h1>Specimen Card Services</h1>
<div class="sub">${CARD_LABEL} &middot; Statement ${s.index} of 12</div>

<div class="meta">
  <div><span class="lbl">Cardholder</span><br><strong>R J TESTWORTH</strong></div>
  <div><span class="lbl">Card number</span><br><strong>&bull;&bull;&bull;&bull; &bull;&bull;&bull;&bull; &bull;&bull;&bull;&bull; ${CARD_LAST4}</strong></div>
  <div><span class="lbl">Statement period</span><br><strong>${human(s.period.start)} &ndash; ${human(s.period.end)}</strong></div>
  <div><span class="lbl">Previous balance</span><br><strong>&pound;${fmt(s.previousBalancePence)}</strong></div>
  <div><span class="lbl">Payments &amp; credits</span><br><strong>&pound;${fmt(s.paymentsPence)}</strong></div>
  <div><span class="lbl">New balance</span><br><strong>&pound;${fmt(s.newBalancePence)}</strong></div>
</div>

<table>
  <thead>
    <tr>
      <th>Date</th>
      <th>Transaction</th>
      <th class="n">Purchases</th>
      <th class="n">Payments / credits</th>
    </tr>
  </thead>
  <tbody>
    ${s.lines
      .map(
        (l) => `<tr>
      <td>${human(l.date)}</td>
      <td>${l.description}</td>
      <td class="n">${l.purchasePence === null ? "" : fmt(l.purchasePence)}</td>
      <td class="n">${l.paymentPence === null ? "" : fmt(l.paymentPence)}</td>
    </tr>`,
      )
      .join("\n    ")}
  </tbody>
  <tfoot>
    <tr>
      <td colspan="2">Totals</td>
      <td class="n">${fmt(s.purchasesPence)}</td>
      <td class="n">${fmt(s.paymentsPence)}</td>
    </tr>
  </tfoot>
</table>

<div class="foot">
  Specimen document generated for testing the Quibo document pipeline. Specimen Card
  Services is a fictional issuer and R J Testworth is a fictional cardholder. No part of
  this document represents a real card, a real person or a real transaction.<br>
  Previous balance &pound;${fmt(s.previousBalancePence)} + purchases
  &pound;${fmt(s.purchasesPence)} &minus; payments &pound;${fmt(s.paymentsPence)} = new
  balance &pound;${fmt(s.newBalancePence)}.
</div>`;

/* ─────────────────────────────── emit ──────────────────────────────────────── */

const expected = statements.map((s) => ({
  cardLabel: CARD_LABEL,
  periodStart: iso(s.period.start),
  periodEnd: iso(s.period.end),
  previousBalancePence: s.previousBalancePence,
  newBalancePence: s.newBalancePence,
  transactions: s.lines.map((l) => ({
    date: iso(l.date),
    description: l.description,
    purchasePence: l.purchasePence,
    paymentOrCreditPence: l.paymentPence,
  })),
  unreadable: [],
}));

await mkdir(OUT_DIR, { recursive: true });

const browser = await chromium.launch();
const tab = await browser.newPage();

for (const s of statements) {
  await tab.setContent(page(s), { waitUntil: "load" });
  const name = `card-${String(s.index).padStart(2, "0")}-${iso(
    s.period.start,
  )}-to-${iso(s.period.end)}.pdf`;
  await tab.pdf({
    path: join(OUT_DIR, name),
    format: "A4",
    printBackground: true,
  });
  console.log(`  ${name}`);
}

await browser.close();

await writeFile(
  join(OUT_DIR, "expected.json"),
  `${JSON.stringify(expected, null, 2)}\n`,
  "utf8",
);

const totalPurchases = statements.reduce((t, s) => t + s.purchasesPence, 0);
const totalPayments = statements.reduce((t, s) => t + s.paymentsPence, 0);

console.log(`
12 specimen credit-card statements written to ${OUT_DIR}

  Opening (previous) balance   £${fmt(OPENING_BALANCE_PENCE)}
  Total purchases              £${fmt(totalPurchases)}
  Total payments / credits     £${fmt(totalPayments)}
  Closing (new) balance        £${fmt(statements.at(-1).newBalancePence)}

  Every statement closes on previous + purchases − payments = new, to the penny,
  and each new balance IS the next previous balance, so the batch chains.

⚠️  If you changed the money story, copy expected.json over
    test/fixtures/specimen-card-statements.expected.json — gen-card-statements.verify.test.ts
    checks that fixture by default and the two drift silently otherwise.
`);
