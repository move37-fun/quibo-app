# Box-by-box Online Filing Handover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Present the paper pack's own figures box by box so a subbie types them into their own HMRC account, moving their deadline from 31 October to 31 January without Quibo ever filing.

**Architecture:** One new pure module (`lib/filing/online-handover.ts`) reads the output of the existing `prepareSa103sReturn` and returns ordered, display-ready rows; a new `?format=boxes` response on the existing `POST /api/prepared-return` serves them, so every refusal is shared with the PDF path rather than reimplemented. `PrepareReturnForm` submits once, lands on a route-choice screen, and the PDF stays one click away.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind v4, shadcn/ui `base-nova` on Base UI, Vitest, Biome.

**Spec:** [docs/superpowers/specs/2026-08-12-online-filing-handover-design.md](../specs/2026-08-12-online-filing-handover-design.md)

## Global Constraints

- **British English in all prose, copy, comments, commit messages and our own identifiers** — `organise`, `categorise`, `normalise`, `behaviour`, `colour`, `analyse`, `licence` (noun) / `license` (verb), `cancelled`. Never respell an external identifier (`authorization` header, `unoptimized`, npm package names).
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Work on a branch cut from `develop`; open one PR whose **title is a Conventional Commit**.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before each commit. Single file: `npx vitest run <path>`.
- **`lib/filing/` is pure and deterministic** — no `Date.now()`, no `new Date()`, no network, no clock. Same input, same bytes.
- **Never invent an authoritative tax figure or box number.** Box numbers come from `config/hmrc-boxes.ts`; labels are quoted from the form's printed wording.
- **PII never leaves the request.** The prepared-return flow is stateless: no store, no Supabase write, no PII at rest, and **no personal or monetary figure in any analytics payload**.
- **The feature rides `PAPER_POST_FLOW_ENABLED`.** No new flag. That flag is already `true` in staging *and* production, so **there is no staging-only window** — this reaches real customers on merge.
- **Money copies bare:** `42000`, never `£42,000` and never `42,000`. HMRC's boxes want a number.
- If you run `npm run build` inside a git worktree, run `npm ci` in that worktree first — Turbopack will not resolve from the parent checkout.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `config/hmrc-boxes.ts` (modify) | Add `SA103S_DETAIL_BOX_MAP` — the six non-figure box rows (1, 2, 5Q, 6Q, 7, 8) beside the existing `SA103S_BOX_MAP`. Stays the single owner of every box number. |
| `lib/filing/online-handover.ts` (create) | Pure: `PreparedReturn` → ordered `OnlineHandover` rows. The PII allow-list lives here. |
| `app/api/prepared-return/route.ts` (modify) | Add the `?format=boxes` branch after all existing validation. |
| `components/file-help/CopyFigureButton.tsx` (create) | The clipboard chip, extracted from `HmrcBoxGuide` so there is one implementation. |
| `components/file-help/OnlineHandover.tsx` (create) | Renders the handover rows. Presentational; decides nothing. |
| `components/file-help/FilingRouteChoice.tsx` (create) | The "your return is ready" two-card screen. Presentational. |
| `components/file-help/PrepareReturnForm.tsx` (modify) | Submits `?format=boxes`, holds the handover in state, renders form → routes → online. Payload builder extracted so both requests send the same body. |
| `components/file-help/HmrcBoxGuide.tsx` (modify) | Import the extracted `CopyFigureButton`; delete its local copy. No behaviour change. |
| `lib/analytics/track.ts` (modify) | Add `filing_route_chosen` to the `TrackEvent` union. |
| `components/Calculator.tsx` (modify) | Fire `filing_route_chosen` with trade/town, per the established "parent builds the payload" rule. |
| `.claude/rules/analytics-events.md`, `.claude/rules/filing.md`, `CLAUDE.md` (modify) | Document the event and the tax-year trap. |

---

### Task 1: The six non-figure box rows

`SA103S_BOX_MAP` holds only the six *figure* boxes. The business rows the online journey asks
for (1, 2, 5Q, 6Q, 7, 8) exist today only as prose in `config/hmrc-pdf-layout.ts` field
comments, so they need a structured home next to their siblings.

No new Aaron sign-off: he reviewed all six on the generated PDF on 5 Aug 2026, and
`SA103S_PDF_LAYOUT_SIGNED_OFF` is `true`, so those numbers are already asserted on a return a
subbie signs and posts. Record that evidence in the comment so nobody re-opens it.

**Files:**
- Modify: `config/hmrc-boxes.ts` (add after `SA103S_BOX_MAP`, around line 263)
- Test: `config/hmrc-boxes.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `Sa103sDetailBoxKey`, `Sa103sDetailBox`, `SA103S_DETAIL_BOX_MAP` from `@/config/hmrc-boxes`.

- [ ] **Step 1: Write the failing test**

Append to `config/hmrc-boxes.test.ts`:

```ts
describe("SA103S_DETAIL_BOX_MAP", () => {
  it("lists the six non-figure boxes in the form's reading order", () => {
    expect(SA103S_DETAIL_BOX_MAP.map((b) => b.box)).toEqual([
      "1",
      "2",
      "5Q",
      "6Q",
      "7",
      "8",
    ]);
  });

  it("keys each row to the prepared-return field it reads", () => {
    expect(SA103S_DETAIL_BOX_MAP.map((b) => b.key)).toEqual([
      "businessDescription",
      "businessPostcode",
      "startedInYear",
      "ceasedInYear",
      "accountingDate",
      "accountingBasis",
    ]);
  });

  it("never collides with a figure box", () => {
    const figures = new Set(SA103S_BOX_MAP.map((b) => b.box));
    for (const detail of SA103S_DETAIL_BOX_MAP) {
      expect(figures.has(detail.box)).toBe(false);
    }
  });

  it("keeps box 8 as the cash-basis box the form says must stay empty", () => {
    const box8 = SA103S_DETAIL_BOX_MAP.find((b) => b.box === "8");
    expect(box8?.key).toBe("accountingBasis");
    // The polarity trap: a TICK declares traditional accounting, blank declares cash.
    expect(SA103S_CASH_BASIS_EMPTY_BOXES).toContain("8");
  });
});
```

Add `SA103S_CASH_BASIS_EMPTY_BOXES` and `SA103S_DETAIL_BOX_MAP` to the existing import block at
the top of that test file.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run config/hmrc-boxes.test.ts`
Expected: FAIL — `SA103S_DETAIL_BOX_MAP` is not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `config/hmrc-boxes.ts`, immediately after `SA103S_BOX_MAP`:

```ts
/**
 * Stable identity for each NON-FIGURE box the online handover shows.
 *
 * Distinct from `Sa103sBoxKey`, which names the six boxes carrying money. These six carry
 * a description, a postcode, two Yes/No answers, a date and one box that must stay empty —
 * so they have no `Sa103sBoxValue` and are never fed to `computeSa103sBoxes`.
 */
export type Sa103sDetailBoxKey =
  | "businessDescription" // box 1
  | "businessPostcode" // box 2
  | "startedInYear" // box 5Q (and box 5's date on a Yes)
  | "ceasedInYear" // box 6Q (and box 6's date on a Yes)
  | "accountingDate" // box 7
  | "accountingBasis"; // box 8 — stays EMPTY on the cash basis

/** One non-figure SA103S box, as printed on the form. */
export interface Sa103sDetailBox {
  /** SA103S box number, e.g. "5Q". */
  box: string;
  key: Sa103sDetailBoxKey;
  /** Human label as printed on the SA103S form. */
  label: string;
  /** Short plain-English help shown under the box. */
  hint: string;
}

/**
 * The six non-figure boxes the online journey asks for, in the short form's reading order.
 *
 * WHY THESE NEED NO FRESH SIGN-OFF. Every one was reviewed by Aaron on the GENERATED PDF on
 * 5 Aug 2026 — 5Q/6Q "working correctly, ticks are in the right boxes"; box 7 "fill it
 * automatically as 05/04/2026" on his own instruction; box 2 added at his request ("please add
 * that as a question too"); and box 8 left unticked as the form-level consequence of his
 * cash-basis ruling of 7 Aug 2026. `SA103S_PDF_LAYOUT_SIGNED_OFF` is true, so these numbers are
 * already asserted on a return a subbie signs and posts — showing the same number on screen
 * asserts strictly less than printing it did.
 *
 * Labels are quoted from the form's printed wording, which config/hmrc-pdf-layout.ts's field
 * docs already reproduce verbatim — a checkable source rather than a remembered one.
 *
 * Box 8's POLARITY is the trap: the 2025-26 form prints "If you've used traditional accounting
 * rather than cash basis … put 'X' in the box", so a tick declares ACCRUALS and blank declares
 * cash. On the pre-April-2024 form it meant the opposite. The hint must therefore tell the
 * subbie to LEAVE IT ALONE, never to tick it. See SA103S_CASH_BASIS_EMPTY_BOXES.
 */
export const SA103S_DETAIL_BOX_MAP: readonly Sa103sDetailBox[] = [
  {
    box: "1",
    key: "businessDescription",
    label: "Description of business",
    hint: "What you do — the trade you told us, in a few words.",
  },
  {
    box: "2",
    key: "businessPostcode",
    label: "Postcode of your business address",
    hint: "If you work from home, this is your home postcode.",
  },
  {
    box: "5Q",
    key: "startedInYear",
    label: "Did this business start after 5 April 2025?",
    hint: "You must answer this one — leaving it blank makes the return incomplete.",
  },
  {
    box: "6Q",
    key: "ceasedInYear",
    label: "Did this business cease before 6 April 2026?",
    hint: "You must answer this one too, even though most people answer No.",
  },
  {
    box: "7",
    key: "accountingDate",
    label: "Date your books or accounts are made up to",
    hint: "5 April, the end of the tax year — unless you stopped trading, when it's your last day.",
  },
  {
    box: "8",
    key: "accountingBasis",
    label: "If you've used traditional accounting rather than cash basis, put 'X' in the box",
    hint: "Leave this one empty. Empty means the cash basis, which is what your figures use — ticking it would say the opposite.",
  },
] as const;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run config/hmrc-boxes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add config/hmrc-boxes.ts config/hmrc-boxes.test.ts
git commit -m "feat(filing): map the six non-figure SA103S boxes the online journey asks for"
```

---

### Task 2: The pure handover module

**Files:**
- Create: `lib/filing/online-handover.ts`
- Test: `lib/filing/online-handover.test.ts`

**Interfaces:**
- Consumes: `SA103S_DETAIL_BOX_MAP` (Task 1); `PreparedReturn`, `PreparedBox`, `prepareSa103sReturn` from `@/lib/filing/sa103s-return`; `SA103S_BOX_MAP` from `@/config/hmrc-boxes`.
- Produces:
  ```ts
  type HandoverAction =
    | { kind: "copy"; display: string; copyValue: string }
    | { kind: "type"; display: string }
    | { kind: "answer"; display: string }
    | { kind: "blank" };
  interface HandoverRow { box: string; label: string; hint?: string; action: HandoverAction }
  interface OnlineHandover { taxYear: string; business: readonly HandoverRow[]; figures: readonly HandoverRow[] }
  function onlineHandoverFrom(prepared: PreparedReturn): OnlineHandover;
  ```

- [ ] **Step 1: Write the failing test**

Create `lib/filing/online-handover.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  type FilingPersonalDetails,
  prepareSa103sReturn,
} from "@/lib/filing/sa103s-return";
import { onlineHandoverFrom } from "./online-handover";

/** A printed-identifier subbie who traded the whole year — the ordinary case. */
function personal(
  overrides: Partial<Extract<FilingPersonalDetails, { identifiers: "printed" }>> = {},
): FilingPersonalDetails {
  return {
    identifiers: "printed",
    fullName: "Jordan Reyes",
    utr: "1234567890",
    nino: "AB123456C",
    dateOfBirth: "1985-03-07",
    address: { line1: "12 Example Row", town: "Newcastle", postcode: "NE1 1AA" },
    businessPostcode: "NE6 5AA",
    businessDescription: "Plumber",
    taxYear: "2025/26",
    region: "rest_of_uk",
    trading: { startedInYear: false, ceasedInYear: false },
    supplementaryPages: {
      employment: false,
      selfEmployment: true,
      partnership: false,
      ukProperty: false,
      foreign: false,
      trusts: false,
      capitalGains: false,
      residence: false,
      additionalInformation: false,
    },
    ...overrides,
  } as FilingPersonalDetails;
}

const PROFIT = { turnover: 42_000, totalAllowableExpenses: 6_240, cisDeducted: 8_400 };

function handover(
  figures = PROFIT,
  who: FilingPersonalDetails = personal(),
) {
  return onlineHandoverFrom(prepareSa103sReturn({ personal: who, figures }));
}

describe("onlineHandoverFrom — the figure rows", () => {
  it("lists the money boxes in the form's reading order", () => {
    expect(handover().figures.map((r) => r.box)).toEqual([
      "9",
      "20",
      "21",
      "28",
      "31",
      "38",
    ]);
  });

  it("copies money as bare digits — no currency symbol, no separators", () => {
    const box9 = handover().figures.find((r) => r.box === "9");
    expect(box9?.action).toEqual({
      kind: "copy",
      display: "£42,000",
      copyValue: "42000",
    });
  });

  it("renders an absent box 28/31 as 'leave it blank', never as zero", () => {
    // Expenses equal to turnover: box 21 is not positive, so prepareSa103sReturn
    // OMITS boxes 28 and 31 — the form completes them only if positive.
    const rows = handover({
      turnover: 42_000,
      totalAllowableExpenses: 42_000,
      cisDeducted: 8_400,
    }).figures;
    const box28 = rows.find((r) => r.box === "28");
    expect(box28?.action).toEqual({ kind: "blank" });
    expect(JSON.stringify(rows)).not.toContain('"copyValue":"0"');
  });
});

describe("onlineHandoverFrom — the business rows", () => {
  it("answers 5Q/6Q as No for a whole-year business and shows no date rows", () => {
    const rows = handover().business;
    expect(rows.map((r) => r.box)).toEqual(["1", "2", "5Q", "6Q", "7", "8"]);
    expect(rows.find((r) => r.box === "5Q")?.action).toEqual({
      kind: "answer",
      display: "No",
    });
  });

  it("surfaces box 5's date when the business started in the year", () => {
    const rows = handover(PROFIT, personal({
      trading: { startedInYear: true, startDate: "2025-06-01", ceasedInYear: false },
    })).business;
    expect(rows.map((r) => r.box)).toEqual(["1", "2", "5Q", "5", "6Q", "7", "8"]);
    expect(rows.find((r) => r.box === "5Q")?.action).toEqual({
      kind: "answer",
      display: "Yes",
    });
    // A date spans three inputs online, so it is typed, never copied.
    expect(rows.find((r) => r.box === "5")?.action).toEqual({
      kind: "type",
      display: "01 06 2025",
    });
  });

  it("carries the final date of trading into box 7 when the business ceased", () => {
    const rows = handover(PROFIT, personal({
      trading: { startedInYear: false, ceasedInYear: true, ceaseDate: "2025-11-30" },
    })).business;
    expect(rows.map((r) => r.box)).toEqual(["1", "2", "5Q", "6Q", "6", "7", "8"]);
    expect(rows.find((r) => r.box === "7")?.action).toEqual({
      kind: "type",
      display: "30 11 2025",
    });
  });

  it("tells the subbie to leave box 8 empty rather than tick it", () => {
    const box8 = handover().business.find((r) => r.box === "8");
    expect(box8?.action).toEqual({ kind: "answer", display: "Leave empty" });
  });

  it("omits the whole business group on the handwritten route", () => {
    // 5Q/6Q were never asked on that ops path and box 7 derives from 6Q, so there is
    // nothing true to show. A blank row would read as lost details; a defaulted "No"
    // would assert the business traded all year.
    const rows = handover(PROFIT, {
      identifiers: "handwritten",
      fullName: "Jordan Reyes",
      businessDescription: "Plumber",
      taxYear: "2025/26",
      region: "rest_of_uk",
    } as FilingPersonalDetails);
    expect(rows.business).toEqual([]);
    expect(rows.figures.length).toBe(6);
  });
});

describe("onlineHandoverFrom — the PII allow-list", () => {
  it("carries no identity or bank detail anywhere in its payload", () => {
    const json = JSON.stringify(
      handover(PROFIT, personal({
        bankDetails: {
          bankName: "Example Bank plc",
          accountHolder: "Jordan Reyes",
          sortCode: "004455",
          accountNumber: "01234567",
        },
      })),
    );
    for (const secret of [
      "Jordan Reyes",
      "1234567890",
      "AB123456C",
      "1985-03-07",
      "12 Example Row",
      "004455",
      "01234567",
    ]) {
      expect(json).not.toContain(secret);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/filing/online-handover.test.ts`
Expected: FAIL — cannot resolve `./online-handover`.

- [ ] **Step 3: Write minimal implementation**

Create `lib/filing/online-handover.ts`:

```ts
/**
 * The box-by-box ONLINE handover — the same prepared figures, shaped for someone typing them
 * into their own HMRC account instead of posting a form.
 *
 * PURE and deterministic, like the rest of lib/filing/: no clock, no network, no I/O.
 *
 * IT READS `prepareSa103sReturn`'S OUTPUT AND COMPUTES NOTHING. That is the whole point —
 * Rich's scope reminder was "the figures presented must be the same ones the paper pack would
 * carry, from the same computation — not a second implementation that can drift". There is no
 * arithmetic here to drift: box values arrive already computed and already ordered.
 *
 * THE RETURN VALUE IS AN ALLOW-LIST, BUILT FIELD BY FIELD. `PreparedReturn` carries the
 * subbie's name, UTR, NI number, date of birth, address and bank details; this payload is sent
 * to the browser, so a spread of `prepared` — now or in a later edit — would put all of that
 * into a response that has no reason to hold any of it. Every field below is named explicitly,
 * and lib/filing/online-handover.test.ts asserts none of those values can appear.
 */
import { SA103S_BOX_MAP, SA103S_DETAIL_BOX_MAP } from "@/config/hmrc-boxes";
import { formatGBP } from "@/lib/format";
import type { PreparedReturn } from "./sa103s-return";

/**
 * What the subbie does with a row in the online journey.
 *
 * FOUR kinds rather than "a value or nothing", because the four demand different actions and
 * a single shape would flatten them into one misleading instruction:
 * - `copy` — money. Copies BARE digits; HMRC's boxes want a number, not "£42,000".
 * - `type` — a date. The online journey splits a date across three inputs, so a clipboard
 *   string fits none of them; showing "01 06 2025" and offering no copy button is the honest
 *   affordance, not a missing feature.
 * - `answer` — a Yes/No, or "leave empty". Not text to paste either.
 * - `blank` — the form wants this box only if the figure is positive, so there is nothing to
 *   enter. Distinct from a zero, which would assert a figure the subbie never gave.
 */
export type HandoverAction =
  | { kind: "copy"; display: string; copyValue: string }
  | { kind: "type"; display: string }
  | { kind: "answer"; display: string }
  | { kind: "blank" };

/** One row of the handover: which box, what it's called on the form, and what to do. */
export interface HandoverRow {
  /** SA103S box number as printed, e.g. "20", "5Q". */
  box: string;
  /** The form's own printed label. */
  label: string;
  /** Plain-English help. */
  hint?: string;
  action: HandoverAction;
}

/** The whole handover, grouped the way the online journey asks for it. */
export interface OnlineHandover {
  taxYear: string;
  /** Boxes 1, 2, 5Q, (5), 6Q, (6), 7, 8 — empty on the handwritten route (see below). */
  business: readonly HandoverRow[];
  /** Boxes 9, 20, 21, 28, 31, 38, in the box map's reading order. */
  figures: readonly HandoverRow[];
}

/** ISO "YYYY-MM-DD" → "DD MM YYYY", the spacing of HMRC's own three date inputs. */
function displayDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day} ${month} ${year}`;
}

/** The label/hint for a non-figure box, by key. Throws rather than rendering an unlabelled row. */
function detail(key: string): { box: string; label: string; hint: string } {
  const entry = SA103S_DETAIL_BOX_MAP.find((b) => b.key === key);
  if (!entry) throw new Error(`No SA103S detail box for key: ${key}`);
  return { box: entry.box, label: entry.label, hint: entry.hint };
}

export function onlineHandoverFrom(prepared: PreparedReturn): OnlineHandover {
  const { sa100, sa103s } = prepared;

  // Money rows: value and order come from `prepared.sa103s`, which is already built from
  // SA103S_BOX_MAP. A box the form wants only when positive is ABSENT there, and absence
  // becomes the "leave it blank" instruction rather than a zero.
  const present = new Map(sa103s.map((b) => [b.box, b]));
  const figures: HandoverRow[] = [];
  for (const box of ["9", "20", "21", "28", "31", "38"]) {
    const filled = present.get(box);
    const label = filled?.label ?? labelForFigureBox(box);
    figures.push({
      box,
      label,
      action: filled
        ? {
            kind: "copy",
            display: formatGBP(filled.value),
            // Bare digits: no "£", no thousands separator. Whole pounds already.
            copyValue: String(filled.value),
          }
        : { kind: "blank" },
    });
  }

  // The business group is OMITTED WHOLESALE on the handwritten route rather than rendered
  // with empty rows. That route never asked 5Q/6Q — and box 7's date is derived from 6Q — so
  // there is no true answer to show. A blank row reads as though we lost their details, and a
  // defaulted "No" would assert on a signed return that the business traded the whole year.
  // Same instinct as renderPreparedReturnHtml dropping the identity rows wholesale.
  if (sa100.identifiers === "handwritten") {
    return { taxYear: sa100.taxYear, business: [], figures };
  }

  const business: HandoverRow[] = [
    {
      ...detail("businessDescription"),
      action: { kind: "answer", display: sa100.businessDescription },
    },
    {
      ...detail("businessPostcode"),
      action: { kind: "answer", display: sa100.businessPostcode },
    },
    {
      ...detail("startedInYear"),
      action: {
        kind: "answer",
        display: sa100.trading.startedInYear ? "Yes" : "No",
      },
    },
  ];
  // Box 5 exists only on a Yes to 5Q, and the type guarantees the date is present then.
  if (sa100.trading.startedInYear && sa100.trading.startDate) {
    business.push({
      box: "5",
      label: "Date your business started",
      action: { kind: "type", display: displayDate(sa100.trading.startDate) },
    });
  }
  business.push({
    ...detail("ceasedInYear"),
    action: {
      kind: "answer",
      display: sa100.trading.ceasedInYear ? "Yes" : "No",
    },
  });
  if (sa100.trading.ceasedInYear && sa100.trading.ceaseDate) {
    business.push({
      box: "6",
      label: "Final date of trading",
      action: { kind: "type", display: displayDate(sa100.trading.ceaseDate) },
    });
  }
  business.push({
    // Box 7 is `accountingDateFor`'s output, never asked and never a constant: the tax year
    // end normally, the box 6 final date of trading when the business ceased in the year.
    ...detail("accountingDate"),
    action: { kind: "type", display: displayDate(sa100.accountingDate) },
  });
  business.push({
    ...detail("accountingBasis"),
    // "Leave empty" and NOT a tick: blank declares the cash basis on the 2025-26 form,
    // which is the basis these figures use. See SA103S_CASH_BASIS_EMPTY_BOXES.
    action: { kind: "answer", display: "Leave empty" },
  });

  return { taxYear: sa100.taxYear, business, figures };
}

/**
 * The printed label for a figure box that is ABSENT from `prepared.sa103s`.
 *
 * Only boxes 28 and 31 can be absent (the form completes them if positive), and the row still
 * has to say which box to leave blank — so the label is read from the box map rather than
 * left empty.
 */
function labelForFigureBox(box: string): string {
  const entry = SA103S_BOX_MAP.find((b) => b.box === box);
  if (!entry) throw new Error(`No SA103S box in the map for: ${box}`);
  return entry.label;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/filing/online-handover.test.ts`
Expected: PASS, all 10 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/filing/online-handover.ts lib/filing/online-handover.test.ts
git commit -m "feat(filing): shape the prepared figures into an online box-by-box handover"
```

---

### Task 3: `?format=boxes` on the existing route

The branch goes **after** every existing check, so the refusals are shared rather than
reimplemented. The parameterised test is the mechanical enforcement of "must refuse
identically".

**Files:**
- Modify: `app/api/prepared-return/route.ts:583-621`
- Test: `app/api/prepared-return/route.test.ts`

**Interfaces:**
- Consumes: `onlineHandoverFrom` (Task 2).
- Produces: `POST /api/prepared-return?format=boxes` → `200 { ok: true, handover: OnlineHandover }`.

- [ ] **Step 1: Write the failing test**

Append to `app/api/prepared-return/route.test.ts`:

```ts
describe("POST /api/prepared-return?format=boxes — the online handover", () => {
  const boxesPost = (body: unknown) =>
    new Request("http://localhost/api/prepared-return?format=boxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("returns the grouped handover rows", async () => {
    state.flag = true;
    const res = await POST(boxesPost(validBody()));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      handover: {
        taxYear: string;
        business: { box: string }[];
        figures: { box: string; action: { kind: string; copyValue?: string } }[];
      };
    };
    expect(body.ok).toBe(true);
    expect(body.handover.taxYear).toBe("2025/26");
    expect(body.handover.business.map((r) => r.box)).toEqual([
      "1",
      "2",
      "5Q",
      "6Q",
      "7",
      "8",
    ]);
    // turnover 42,000 − expenses 9,000 = 33,000 profit, copied bare.
    const box21 = body.handover.figures.find((r) => r.box === "21");
    expect(box21?.action.copyValue).toBe("33000");
  });

  it("sends no identity or bank detail to the browser", async () => {
    state.flag = true;
    const withBank = validBody() as Record<string, unknown> & {
      personal: Record<string, unknown>;
    };
    withBank.personal.bankDetails = validBank();
    const text = await (await POST(boxesPost(withBank))).text();
    for (const secret of [
      "Jordan Reyes",
      "1234567890",
      "AB123456C",
      "1985-03-07",
      "12 Example Row",
      "01234567",
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("404s while the flow is dark, like every other branch", async () => {
    state.flag = false;
    expect((await POST(boxesPost(validBody()))).status).toBe(404);
  });
});

// Rich's scope reminder: "where the paper route refuses to proceed … this route must refuse
// identically, because the constraint is the taxpayer's circumstances rather than the medium."
// Parameterising over the formats is what stops the two drifting.
describe.each(["pdf", "boxes"] as const)(
  "POST /api/prepared-return?format=%s — refuses identically",
  (format) => {
    const send = (body: unknown) =>
      POST(
        new Request(`http://localhost/api/prepared-return?format=${format}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

    it("400s on a tax year we hold no signed-off figures for", async () => {
      state.flag = true;
      const body = validBody();
      body.personal.taxYear = "2022/23";
      const res = await send(body);
      expect(res.status).toBe(400);
      expect(res.headers.get("content-type")).toContain("application/json");
    });

    it("400s at or above the short-form turnover limit", async () => {
      state.flag = true;
      const body = validBody();
      body.figures.turnover = 90_000;
      expect((await send(body)).status).toBe(400);
    });

    it("400s on a net loss", async () => {
      state.flag = true;
      const body = validBody();
      body.figures.totalAllowableExpenses = 50_000;
      expect((await send(body)).status).toBe(400);
    });

    it("400s on a Yes to a supplementary page we don't prepare", async () => {
      state.flag = true;
      const body = validBody();
      body.personal.supplementaryPages = supplementaryPages({ ukProperty: true });
      expect((await send(body)).status).toBe(400);
    });

    it("400s on an unconfirmed declaration", async () => {
      state.flag = true;
      const body = validBody() as Record<string, unknown>;
      body.declaration = {
        confirmations: {},
        declarationVersion: DECLARATION_VERSION,
      };
      expect((await send(body)).status).toBe(400);
    });
  },
);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run app/api/prepared-return/route.test.ts`
Expected: FAIL — the `?format=boxes` request falls through to the HTML branch, so
`body.handover` is undefined and `body.html` is a string.

- [ ] **Step 3: Write minimal implementation**

In `app/api/prepared-return/route.ts`, replace the final two statements (currently lines
619-620, the `renderPreparedReturnHtml` call and its response) with:

```ts
  const format = new URL(request.url).searchParams.get("format");

  // `?format=boxes` — the ONLINE handover: the same `prepared` object the PDF branch just
  // used, reshaped for someone typing into their own HMRC account. It sits AFTER every check
  // above deliberately, so the tax-year, turnover, loss, TR2 and declaration refusals are
  // shared with the paper route rather than reimplemented for this one.
  //
  // THE TAX-YEAR CHECK LOOKS RELAXABLE HERE AND IS NOT. This branch needs no PDF template, so
  // "we only hold one form year" reads like it doesn't apply — but SA103S_BOX_MAP is signed off
  // for 2025/26 only and config/tax-rates.ts holds that one year, while TAX_YEAR_OPTIONS offers
  // four. A 2022/23 handover would be right-looking numbers off the wrong table, with nothing
  // on screen to reveal it.
  if (format === "boxes") {
    return NextResponse.json(
      { ok: true, handover: onlineHandoverFrom(prepared) },
      { status: 200 },
    );
  }

  const html = renderPreparedReturnHtml(prepared);
  return NextResponse.json({ ok: true, html }, { status: 200 });
```

And change the PDF branch's condition (line 589) from
`if (new URL(request.url).searchParams.get("format") === "pdf") {` to `if (format === "pdf") {`,
moving the `const format = …` line above it so both branches read one parse of the URL.

Add the import:

```ts
import { onlineHandoverFrom } from "@/lib/filing/online-handover";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run app/api/prepared-return/route.test.ts`
Expected: PASS, including all 10 parameterised refusal cases (5 per format).

- [ ] **Step 5: Commit**

```bash
git add app/api/prepared-return/route.ts app/api/prepared-return/route.test.ts
git commit -m "feat(filing): serve the online handover from the prepared-return route"
```

---

### Task 4: The clipboard chip, extracted

`HmrcBoxGuide` has a private `CopyButton`. The handover needs the same behaviour, and two
clipboard implementations would drift on the bare-digits rule. Extract it, then have both use
it. Behaviour is unchanged — `HmrcBoxGuide.test.tsx` must stay green untouched.

**Files:**
- Create: `components/file-help/CopyFigureButton.tsx`
- Modify: `components/file-help/HmrcBoxGuide.tsx:273-306` (delete the local `CopyButton`, import the shared one)
- Test: `components/file-help/HmrcBoxGuide.test.tsx` (existing — must pass unchanged)

**Interfaces:**
- Consumes: nothing.
- Produces: `CopyFigureButton({ value }: { value: string })` from `@/components/file-help/CopyFigureButton`.

- [ ] **Step 1: Create the shared component**

Create `components/file-help/CopyFigureButton.tsx`:

```tsx
"use client";

/**
 * The per-box clipboard chip, shared by HmrcBoxGuide and the online handover.
 *
 * Copies the BARE numeric value — no "£", no thousands separator — so it pastes straight into
 * an HMRC form box. Extracted from HmrcBoxGuide when the online handover needed the same
 * affordance: two implementations would drift on exactly that rule, and a copied "£42,000"
 * is a rejected box rather than a cosmetic difference.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function CopyFigureButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable (permissions / insecure context); fail quietly — the
      // figure is still on screen for the subbie to type manually.
    }
  }

  return (
    // A small inline chip, not a full-width action, so it keeps its own dimensions rather than
    // taking the `cta` size — the pill shape is the brand's, the scale is local to the row.
    <Button
      type="button"
      variant="outline"
      onClick={onCopy}
      className="h-auto self-start rounded-full px-4 py-1.5 text-xs font-semibold"
    >
      {copied ? "Copied ✓" : "Copy figure"}
    </Button>
  );
}
```

- [ ] **Step 2: Point `HmrcBoxGuide` at it**

In `components/file-help/HmrcBoxGuide.tsx`: delete the whole `CopyButton` block and its
`/* Copy button */` banner comment at the bottom of the file, add
`import { CopyFigureButton } from "@/components/file-help/CopyFigureButton";` to the imports,
and replace both `<CopyButton value={String(rawValue)} />` usages with
`<CopyFigureButton value={String(rawValue)} />`. Remove `useState` from the React import only
if nothing else in the file uses it — the `expensesInput` state does, so **keep it**.

- [ ] **Step 3: Run the existing tests to verify nothing changed**

Run: `npx vitest run components/file-help/HmrcBoxGuide.test.tsx`
Expected: PASS, unchanged — the extraction is behaviour-preserving.

- [ ] **Step 4: Typecheck**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add components/file-help/CopyFigureButton.tsx components/file-help/HmrcBoxGuide.tsx
git commit -m "refactor(file-help): extract the copy-figure chip so both box surfaces share it"
```

---

### Task 5: The handover screen

Presentational only: it renders the rows it is given and decides nothing. The **copy button
appears on money rows and on no other row** — that is the behaviour to test, because a
clipboard string for a date or a tick fits no field in the online journey.

**Files:**
- Create: `components/file-help/OnlineHandover.tsx`
- Test: `components/file-help/OnlineHandover.test.tsx`

**Interfaces:**
- Consumes: `OnlineHandover`, `HandoverRow` (Task 2); `CopyFigureButton` (Task 4).
- Produces: `OnlineHandoverView({ handover, onBack }: { handover: OnlineHandover; onBack: () => void })`.

- [ ] **Step 1: Write the failing test**

Create `components/file-help/OnlineHandover.test.tsx`:

```tsx
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OnlineHandoverView } from "@/components/file-help/OnlineHandover";
import type { OnlineHandover } from "@/lib/filing/online-handover";

const HANDOVER: OnlineHandover = {
  taxYear: "2025/26",
  business: [
    {
      box: "5Q",
      label: "Did this business start after 5 April 2025?",
      hint: "You must answer this one.",
      action: { kind: "answer", display: "No" },
    },
    {
      box: "7",
      label: "Date your books or accounts are made up to",
      action: { kind: "type", display: "05 04 2026" },
    },
  ],
  figures: [
    {
      box: "9",
      label: "Your turnover",
      action: { kind: "copy", display: "£42,000", copyValue: "42000" },
    },
    {
      box: "28",
      label: "Net business profit for tax purposes",
      action: { kind: "blank" },
    },
  ],
};

describe("OnlineHandoverView", () => {
  it("shows every box number and its figure", () => {
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
    expect(screen.getByText("Box 9")).toBeInTheDocument();
    expect(screen.getByText("£42,000")).toBeInTheDocument();
    expect(screen.getByText("05 04 2026")).toBeInTheDocument();
  });

  it("offers a copy button on money rows only", () => {
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
    // One money row in the fixture ⇒ exactly one copy button. A date or a Yes/No has no
    // clipboard form: the online journey splits a date across three inputs.
    expect(screen.getAllByRole("button", { name: /copy figure/i })).toHaveLength(1);
    const dateRow = screen.getByText("05 04 2026").closest("li");
    expect(
      within(dateRow as HTMLElement).queryByRole("button", { name: /copy figure/i }),
    ).toBeNull();
  });

  it("tells the subbie to leave an absent box blank rather than enter zero", () => {
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
    const box28 = screen.getByText("Box 28").closest("li");
    expect(box28).toHaveTextContent(/leave this box empty/i);
    expect(box28).not.toHaveTextContent("£0");
  });

  it("names the online deadline and says plainly that Quibo does not file", () => {
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
    expect(screen.getByText(/31 January/)).toBeInTheDocument();
    expect(screen.getByText(/we don't file (it )?for you/i)).toBeInTheDocument();
  });

  it("links to HMRC's own sign-in page", () => {
    render(<OnlineHandoverView handover={HANDOVER} onBack={vi.fn()} />);
    expect(screen.getByRole("link", { name: /sign in to hmrc/i })).toHaveAttribute(
      "href",
      "https://www.gov.uk/log-in-file-self-assessment-tax-return",
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/file-help/OnlineHandover.test.tsx`
Expected: FAIL — cannot resolve `@/components/file-help/OnlineHandover`.

- [ ] **Step 3: Write minimal implementation**

Create `components/file-help/OnlineHandover.tsx`:

```tsx
"use client";

/**
 * Box-by-box ONLINE handover (client island) — the figures the subbie types into their own
 * HMRC account, reached from FilingRouteChoice after the return has been prepared.
 *
 * PRESENTATIONAL ONLY: it renders the rows `onlineHandoverFrom` produced and decides nothing.
 * No figure is computed here, and no box number is written here — both arrive in the rows.
 *
 * WHY THIS EXISTS ALONGSIDE THE PDF. Paper filing closes on 31 October; online filing runs to
 * 31 January. Handing over the figures is what opens the November-to-January season without an
 * HMRC integration, and the customer still files — so Quibo stays software rather than an agent.
 *
 * Mirrors HmrcBoxGuide's row layout so the two box surfaces read as one design language.
 */

import { CopyFigureButton } from "@/components/file-help/CopyFigureButton";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemHeader,
  ItemTitle,
} from "@/components/ui/item";
import type { HandoverRow, OnlineHandover } from "@/lib/filing/online-handover";

/** HMRC's own sign-in page for filing a Self Assessment return. */
const HMRC_SIGN_IN_URL =
  "https://www.gov.uk/log-in-file-self-assessment-tax-return";

export function OnlineHandoverView({
  handover,
  onBack,
}: {
  handover: OnlineHandover;
  onBack: () => void;
}) {
  return (
    <div>
      <div className="text-center">
        <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl font-bold">
          🧾
        </span>
        <h2 className="mt-4 text-2xl font-bold">
          Your figures for HMRC online
        </h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Sign in to your HMRC account and work down this list for your{" "}
          {handover.taxYear} return. Filing online gives you until{" "}
          <strong>31 January</strong> — we don&apos;t file it for you, you stay
          in control.
        </p>
      </div>

      {/* No fabricated lead time: we have no verified figure for how long an HMRC online
          account takes to set up, so the copy warns without inventing a number. */}
      <div className="border-border bg-muted mt-4 rounded-2xl border p-4 text-sm">
        <p className="font-semibold">You&apos;ll need your HMRC online account</p>
        <p className="text-muted-foreground mt-1">
          If you haven&apos;t set one up yet, start that first — it isn&apos;t
          instant, so don&apos;t leave it to the last week.
        </p>
        <a
          href={HMRC_SIGN_IN_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-block font-semibold underline decoration-dotted underline-offset-4"
        >
          Sign in to HMRC
        </a>
      </div>

      {handover.business.length > 0 && (
        <>
          <h3 className="mt-6 text-sm font-bold uppercase tracking-widest">
            About your business
          </h3>
          <ul className="mt-3 grid gap-3">
            {handover.business.map((row) => (
              <HandoverRowItem key={row.box} row={row} />
            ))}
          </ul>
        </>
      )}

      <h3 className="mt-6 text-sm font-bold uppercase tracking-widest">
        Your figures
      </h3>
      <ul className="mt-3 grid gap-3">
        {handover.figures.map((row) => (
          <HandoverRowItem key={row.box} row={row} />
        ))}
      </ul>

      <p className="text-muted-foreground mt-5 text-center text-xs">
        Check every figure against your own records before you submit. HMRC works
        out the tax itself once your boxes are in.
      </p>

      <Button
        variant="subtle-link"
        size="block"
        onClick={onBack}
        className="mt-6"
      >
        Back
      </Button>
    </div>
  );
}

/** One row. `render={<li />}` is load-bearing — see HmrcBoxGuide's BoxRow. */
function HandoverRowItem({ row }: { row: HandoverRow }) {
  return (
    <Item render={<li />} variant="outline" className="rounded-2xl p-4">
      <ItemHeader className="items-baseline gap-3">
        <ItemTitle className="text-sm font-bold">Box {row.box}</ItemTitle>
        {row.action.kind !== "blank" && (
          <span className="text-lg font-bold tabular-nums">
            {row.action.display}
          </span>
        )}
      </ItemHeader>

      <ItemContent className="gap-1">
        <ItemTitle className="text-sm font-semibold">{row.label}</ItemTitle>
        {row.hint && (
          <ItemDescription className="text-xs">{row.hint}</ItemDescription>
        )}
      </ItemContent>

      <ItemFooter className="flex-col items-stretch gap-2">
        {row.action.kind === "copy" ? (
          <CopyFigureButton value={row.action.copyValue} />
        ) : row.action.kind === "blank" ? (
          <p className="text-muted-foreground text-xs font-semibold">
            Leave this box empty — the form only wants it filled in if you made a
            profit.
          </p>
        ) : null}
      </ItemFooter>
    </Item>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/file-help/OnlineHandover.test.tsx`
Expected: PASS, all 5 tests.

- [ ] **Step 5: Commit**

```bash
git add components/file-help/OnlineHandover.tsx components/file-help/OnlineHandover.test.tsx
git commit -m "feat(file-help): render the online handover box by box"
```

---

### Task 6: The route-choice screen

**Files:**
- Create: `components/file-help/FilingRouteChoice.tsx`
- Test: `components/file-help/FilingRouteChoice.test.tsx`

**Interfaces:**
- Consumes: nothing beyond UI primitives.
- Produces: `FilingRouteChoice({ taxYear, onFileOnline, onDownloadPdf, downloading, error }: { taxYear: string; onFileOnline: () => void; onDownloadPdf: () => void; downloading: boolean; error: string | null })`.

- [ ] **Step 1: Write the failing test**

Create `components/file-help/FilingRouteChoice.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FilingRouteChoice } from "@/components/file-help/FilingRouteChoice";

function setup(overrides: Partial<Parameters<typeof FilingRouteChoice>[0]> = {}) {
  const props = {
    taxYear: "2025/26",
    onFileOnline: vi.fn(),
    onDownloadPdf: vi.fn(),
    downloading: false,
    error: null,
    ...overrides,
  };
  render(<FilingRouteChoice {...props} />);
  return props;
}

describe("FilingRouteChoice", () => {
  it("offers both routes with their own deadlines", () => {
    setup();
    expect(screen.getByText(/31 January/)).toBeInTheDocument();
    expect(screen.getByText(/31 October/)).toBeInTheDocument();
  });

  it("calls onFileOnline when the online route is chosen", async () => {
    const props = setup();
    await userEvent.click(
      screen.getByRole("button", { name: /show me my figures/i }),
    );
    expect(props.onFileOnline).toHaveBeenCalledTimes(1);
  });

  it("calls onDownloadPdf when the paper route is chosen", async () => {
    const props = setup();
    await userEvent.click(screen.getByRole("button", { name: /download/i }));
    expect(props.onDownloadPdf).toHaveBeenCalledTimes(1);
  });

  it("says plainly that Quibo does not file", () => {
    setup();
    expect(screen.getByText(/we don't file/i)).toBeInTheDocument();
  });

  it("surfaces a PDF failure without hiding either route", () => {
    setup({ error: "We couldn't prepare your PDF. Please try again." });
    expect(screen.getByText(/couldn't prepare your pdf/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /show me my figures/i }),
    ).toBeEnabled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/file-help/FilingRouteChoice.test.tsx`
Expected: FAIL — cannot resolve `@/components/file-help/FilingRouteChoice`.

- [ ] **Step 3: Write minimal implementation**

Create `components/file-help/FilingRouteChoice.tsx`:

```tsx
"use client";

/**
 * "Your return is ready — how do you want to file?" (client island).
 *
 * Shown once POST /api/prepared-return has VALIDATED and prepared the return, never before.
 * That ordering is the point: the route is the authoritative gate, so a choice screen rendered
 * ahead of the server's answer would offer two routes for a return the server then refuses (a
 * blocking TR2 answer, turnover at or above the short-form limit, a net loss).
 *
 * The two deadlines are the whole reason this screen exists — paper closes on 31 October,
 * online runs to 31 January — so each card carries its own.
 *
 * PRESENTATIONAL ONLY: it holds no figures, makes no request, and never sees the personal
 * details. The parent owns both actions.
 */

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";

export function FilingRouteChoice({
  taxYear,
  onFileOnline,
  onDownloadPdf,
  downloading,
  error,
}: {
  taxYear: string;
  /** Show the box-by-box handover. No request — the rows are already loaded. */
  onFileOnline: () => void;
  /** Re-POST with `?format=pdf` and download it. */
  onDownloadPdf: () => void;
  downloading: boolean;
  /** A failed PDF download. Shown without disabling the online route. */
  error: string | null;
}) {
  return (
    <div>
      <div className="text-center">
        <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl font-bold">
          ✅
        </span>
        <h2 className="mt-4 text-2xl font-bold">Your {taxYear} return is ready</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Two ways to get it to HMRC. Either way you check it and you file it —
          we don&apos;t file on your behalf.
        </p>
      </div>

      <ul className="mt-6 grid gap-3">
        {/* Online first: it is the later deadline and the one most subbies can still meet. */}
        <Item render={<li />} variant="outline" className="rounded-2xl p-4">
          <ItemContent className="gap-1">
            <ItemTitle className="text-sm font-bold">
              File it online yourself
            </ItemTitle>
            <ItemDescription className="text-xs">
              We show you every figure and which box it goes in. You type them
              into your own HMRC account. Deadline <strong>31 January</strong>.
            </ItemDescription>
          </ItemContent>
          <ItemFooter>
            <Button type="button" size="block" onClick={onFileOnline}>
              Show me my figures
            </Button>
          </ItemFooter>
        </Item>

        <Item render={<li />} variant="outline" className="rounded-2xl p-4">
          <ItemContent className="gap-1">
            <ItemTitle className="text-sm font-bold">Print it and post it</ItemTitle>
            <ItemDescription className="text-xs">
              We fill in the official SA100 and SA103S for you to check, sign and
              post. Deadline <strong>31 October</strong>.
            </ItemDescription>
          </ItemContent>
          <ItemFooter className="flex-col items-stretch gap-2">
            <Button
              type="button"
              variant="outline"
              size="block"
              onClick={onDownloadPdf}
              disabled={downloading}
            >
              {downloading ? <Spinner /> : "Download my return (PDF)"}
            </Button>
            {error && <FieldError className="font-medium">{error}</FieldError>}
          </ItemFooter>
        </Item>
      </ul>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/file-help/FilingRouteChoice.test.tsx`
Expected: PASS, all 5 tests.

- [ ] **Step 5: Commit**

```bash
git add components/file-help/FilingRouteChoice.tsx components/file-help/FilingRouteChoice.test.tsx
git commit -m "feat(file-help): offer the paper and online filing routes with their deadlines"
```

---

### Task 7: Wire the form — one validated submit, then the choice

Today `onSubmit` **is** the PDF download. It becomes: submit → `?format=boxes` → hold the rows →
render the choice screen. The paper route re-POSTs with `?format=pdf`. The request body is
built by one extracted function so the two calls cannot drift.

**Files:**
- Modify: `components/file-help/PrepareReturnForm.tsx` (imports, new state, `onSubmit`, a new `downloadPdf`, and the render branch above `return (<Form …>`)
- Test: `components/file-help/PrepareReturnForm.test.tsx`

**Interfaces:**
- Consumes: `OnlineHandoverView` (Task 5), `FilingRouteChoice` (Task 6), `POST ?format=boxes` (Task 3), `OnlineHandover` type (Task 2).
- Produces: a new optional prop `onRouteChosen?: (route: "online" | "post") => void`, consumed by Task 8.

- [ ] **Step 1: Write the failing test**

Append to `components/file-help/PrepareReturnForm.test.tsx`:

```tsx
describe("PrepareReturnForm — the filing route choice", () => {
  const HANDOVER = {
    taxYear: "2025/26",
    business: [
      {
        box: "1",
        label: "Description of business",
        action: { kind: "answer", display: "Plumber" },
      },
    ],
    figures: [
      {
        box: "9",
        label: "Your turnover",
        action: { kind: "copy", display: "£42,000", copyValue: "42000" },
      },
    ],
  };

  it("asks the boxes endpoint on submit and offers both routes", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, handover: HANDOVER }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await fillAndSubmit();

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/prepared-return?format=boxes",
      expect.objectContaining({ method: "POST" }),
    );
    expect(
      await screen.findByRole("button", { name: /show me my figures/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /download/i })).toBeInTheDocument();
  });

  it("shows the box-by-box handover when the online route is chosen", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, handover: HANDOVER }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await fillAndSubmit();
    await userEvent.click(
      await screen.findByRole("button", { name: /show me my figures/i }),
    );

    expect(screen.getByText("Box 9")).toBeInTheDocument();
    expect(screen.getByText("£42,000")).toBeInTheDocument();
  });

  it("reports the route chosen, without any figure in the payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, handover: HANDOVER }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const onRouteChosen = vi.fn();

    await fillAndSubmit({ onRouteChosen });
    await userEvent.click(
      await screen.findByRole("button", { name: /show me my figures/i }),
    );

    // The callback carries the ROUTE only. The parent adds trade/town; no figure and no
    // personal detail ever reaches analytics.
    expect(onRouteChosen).toHaveBeenCalledWith("online");
  });

  it("keeps a server refusal on the form and offers no route", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: false,
            error:
              "Your turnover is £90,000 or more, so you need the full self-employment pages (SA103F) rather than the short ones we prepare. Please speak to an accountant.",
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    await fillAndSubmit();

    expect(await screen.findByText(/SA103F/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /show me my figures/i }),
    ).toBeNull();
  });
});
```

`fillAndSubmit` is a helper this file needs: it renders the form with valid props, fills every
required field (name, UTR `1234567890`, NI `AB123456C`, date of birth, address line 1, town,
postcode, business postcode, business description), answers 5Q/6Q "No", answers the nine TR2
questions (Self-employment Yes, the rest No), and clicks submit. Build it from the existing
`renderForm` helper and field-filling already present in this test file rather than writing a
second copy — read the file's top before adding, and extend the existing helper with an
optional props override if one already exists.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/file-help/PrepareReturnForm.test.tsx`
Expected: FAIL — the form still fetches `?format=pdf` and never renders a route choice.

- [ ] **Step 3: Write the implementation**

In `components/file-help/PrepareReturnForm.tsx`:

Add the imports:

```tsx
import { FilingRouteChoice } from "@/components/file-help/FilingRouteChoice";
import { OnlineHandoverView } from "@/components/file-help/OnlineHandover";
import type { OnlineHandover } from "@/lib/filing/online-handover";
```

Add the prop to the component's signature and its doc:

```tsx
  /**
   * Told which route the subbie picked, so the PARENT can fire the analytics event with
   * trade/town — this component never builds an event payload, exactly as FileHelpIntro
   * doesn't (see Calculator.tsx's "Fire from here" comment). Optional: the form works
   * without a listener.
   */
  onRouteChosen,
```

Add state beside `serverError`:

```tsx
  // The prepared box rows, once the server has validated and prepared the return. Non-null is
  // what advances this component from the form to the route choice — so a route can never be
  // offered for a return the route refused.
  const [handover, setHandover] = useState<OnlineHandover | null>(null);
  // Whether the subbie has opened the box list (the online route).
  const [showOnline, setShowOnline] = useState(false);
  // The paper route's own in-flight + error state, separate from the form's submit state.
  const [downloading, setDownloading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
```

Extract the request body. Replace the `body: JSON.stringify({ … })` literal inside `onSubmit`
with a call to a new function defined above `onSubmit`, so both requests send the same bytes:

```tsx
  /**
   * The request body, built ONCE for both formats.
   *
   * Extracted when the paper route became a second request: two literals would drift, and a
   * PDF prepared from a different body than the boxes the subbie just read is the exact
   * failure this flow cannot have.
   */
  function requestBody(values: PrepareValues) {
    return {
      personal: {
        // …EXISTING personal block, moved verbatim from onSubmit…
      },
      figures,
      declaration: {
        confirmations: Object.fromEntries(
          DECLARATION_STATEMENT_IDS.map((id) => [id, true]),
        ),
        declarationVersion: DECLARATION_VERSION,
      },
    };
  }
```

Rewrite `onSubmit` to request the boxes:

```tsx
  async function onSubmit(values: PrepareValues) {
    setServerError(null);

    // `?format=boxes` — the server validates EVERYTHING and prepares the return, then hands
    // back the box rows. Asking for these first (rather than the PDF) is what lets the choice
    // screen appear only after a return the server accepted: every refusal — wrong tax year,
    // turnover at or above the short-form limit, a net loss, a blocking TR2 answer, an
    // unconfirmed declaration — surfaces here, before either route is offered.
    let res: Response;
    try {
      res = await fetch("/api/prepared-return?format=boxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(values)),
      });
    } catch {
      setServerError("Network error. Please try again.");
      return;
    }

    const body = (await res
      .json()
      .catch(() => null)) as { ok?: boolean; handover?: OnlineHandover; error?: string } | null;

    if (!res.ok || !body?.ok || !body.handover) {
      setServerError(body?.error ?? "Something went wrong. Please try again.");
      return;
    }

    setHandover(body.handover);
  }

  /**
   * The paper route: re-POST for the PDF and download it.
   *
   * A second request carrying the same PII is acceptable because the flow is stateless by
   * design — nothing is stored between the two, so there is no server-side handle to pass
   * instead. It sends `requestBody` so the PDF cannot be built from a different body than the
   * boxes already on screen.
   */
  async function downloadPdf() {
    setPdfError(null);
    setDownloading(true);
    try {
      const res = await fetch("/api/prepared-return?format=pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody(form.getValues())),
      });
      if (
        !res.ok ||
        !res.headers.get("content-type")?.includes("application/pdf")
      ) {
        const msg = await res
          .json()
          .then((b: { error?: string }) => b.error)
          .catch(() => undefined);
        setPdfError(msg ?? "Something went wrong. Please try again.");
        return;
      }
      // Download via a temporary blob URL + programmatic anchor click, so the subbie gets a
      // real file to print, sign and post (no pop-up to be blocked).
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      // Hyphenated: taxYear is "2025/26" and a "/" in a download filename is a path separator.
      a.download = `prepared-tax-return-${taxYear.replace(/\//g, "-")}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoke shortly after so the download has started (immediate revoke can race it).
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setPdfError("Network error. Please try again.");
    } finally {
      setDownloading(false);
    }
  }
```

Add the two render branches immediately before the existing `return (<Form {...form}>`:

```tsx
  // The box list. Reached only from the choice screen, which is reached only from a prepared
  // return — so there is no path to a figure the server didn't produce.
  if (handover && showOnline) {
    return (
      <OnlineHandoverView
        handover={handover}
        onBack={() => setShowOnline(false)}
      />
    );
  }

  if (handover) {
    return (
      <FilingRouteChoice
        taxYear={taxYear}
        onFileOnline={() => {
          onRouteChosen?.("online");
          setShowOnline(true);
        }}
        onDownloadPdf={() => {
          onRouteChosen?.("post");
          void downloadPdf();
        }}
        downloading={downloading}
        error={pdfError}
      />
    );
  }
```

Update the component's module doc: it no longer "returns a print-ready HTML the subbie opens" —
it prepares the return, then offers a paper route (PDF, 31 October) and an online route (box by
box, 31 January).

- [ ] **Step 4: Run the tests**

Run: `npx vitest run components/file-help/PrepareReturnForm.test.tsx`
Expected: PASS, including the pre-existing TR2 and personal-details suites.

- [ ] **Step 5: Full suite + typecheck + lint**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all green. `Calculator.test.tsx` in particular must still pass — it asserts the
`prepare_return` step's guards.

- [ ] **Step 6: Commit**

```bash
git add components/file-help/PrepareReturnForm.tsx components/file-help/PrepareReturnForm.test.tsx
git commit -m "feat(file-help): prepare once, then let the subbie choose paper or online"
```

---

### Task 8: The analytics event

The parent builds the payload, as it already does for `file_help_opened`,
`hmrc_box_guide_opened` and `prepared_return_opened` — the child has no trade or town.

**Files:**
- Modify: `lib/analytics/track.ts:11-29`
- Modify: `components/Calculator.tsx:498-522` (the `prepare_return` block)
- Test: `components/Calculator.test.tsx`

**Interfaces:**
- Consumes: `onRouteChosen` (Task 7).
- Produces: the `filing_route_chosen` event.

- [ ] **Step 1: Write the failing test**

Append to `components/Calculator.test.tsx` a test that drives the calculator to
`step === "prepare_return"` the way the existing tests do, stubs `fetch` to return
`{ ok: true, handover: … }` from `?format=boxes`, clicks "Show me my figures", and asserts the
tracked event. Follow the file's existing tracker-stubbing pattern — read the top of the file
first; if it stubs `@/lib/analytics/track`, reuse that mock rather than adding a second.

```tsx
it("tracks which filing route the subbie chose, with no figure in the payload", async () => {
  // …drive to prepare_return and submit the form as the existing tests do…
  await userEvent.click(
    await screen.findByRole("button", { name: /show me my figures/i }),
  );

  expect(trackMock).toHaveBeenCalledWith(
    "filing_route_chosen",
    { product: "plumber", source: "plumber-tax-calculator", town: undefined, route: "online" },
    expect.objectContaining({ sessionId: expect.any(String) }),
  );
  // Trade and town only — never a monetary, tax or personal figure.
  const payload = trackMock.mock.calls.find(
    ([event]) => event === "filing_route_chosen",
  )?.[1] as Record<string, unknown>;
  expect(Object.keys(payload).sort()).toEqual([
    "product",
    "route",
    "source",
    "town",
  ]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/Calculator.test.tsx`
Expected: FAIL — no `filing_route_chosen` call, and `"filing_route_chosen"` is not assignable
to `TrackEvent`.

- [ ] **Step 3: Add the event to the union**

In `lib/analytics/track.ts`, append to `TrackEvent`:

```ts
  // Fired when the subbie picks how to file a prepared return: "online" (box by box, into
  // their own HMRC account, deadline 31 January) or "post" (the printed SA100 + SA103S,
  // deadline 31 October). Bare event — trade/town + the route only, NEVER a monetary, tax or
  // personal figure, exactly like prepared_return_opened. `route` is the point of it: it is
  // the only signal of whether the online path — and so the November-to-January season — is
  // actually being used.
  | "filing_route_chosen";
```

- [ ] **Step 4: Fire it from the parent**

In `components/Calculator.tsx`, add to the `<PrepareReturnForm …>` element:

```tsx
            // Fired HERE, not in the form: the payload needs trade/town, which the form
            // doesn't receive — the same reason file_help_opened and prepared_return_opened
            // are fired from this component. The form reports only which route was picked.
            onRouteChosen={(route) => {
              track(
                "filing_route_chosen",
                { product: trade.id, source: trade.slug, town, route },
                { sessionId, leadId: leadId ?? undefined },
              );
            }}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run components/Calculator.test.tsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/analytics/track.ts components/Calculator.tsx components/Calculator.test.tsx
git commit -m "feat(analytics): record which filing route the subbie chose"
```

---

### Task 9: Documentation

Three docs make claims this change falsifies, and one trap is worth writing down where the next
session will hit it.

**Files:**
- Modify: `.claude/rules/analytics-events.md`
- Modify: `.claude/rules/filing.md`
- Modify: `CLAUDE.md`

- [ ] **Step 1: Add the event to the analytics rule**

In `.claude/rules/analytics-events.md`, add to the events list:

```markdown
- **`filing_route_chosen`** — fired when a subbie picks how to file a prepared return (payload: product, source, **town**, **route**). `route` is `"online"` | `"post"`. Carries **no figure of any kind** — the same rule as `prepared_return_opened`, and for a sharper reason here: this event fires on a screen that is showing the subbie their actual return figures, so it is the one place where copying a displayed value into a payload would look natural. `route` is what tells us whether the online path is being taken, and therefore whether the November-to-January season opened without an HMRC integration.
```

- [ ] **Step 2: Add the tax-year trap to the filing rule**

In `.claude/rules/filing.md`, add to the Traps list:

```markdown
- **Relaxing the tax-year check for the ONLINE handover because it needs no PDF template** — `?format=boxes` returns box numbers and figures, not a filled form, so the guard's stated reason ("`public/hmrc/` holds one form year") reads as though it cannot apply. It still does, for a different reason: `SA103S_BOX_MAP` is signed off for that year only and [config/tax-rates.ts](../../config/tax-rates.ts) holds one year's bands, while `TAX_YEAR_OPTIONS` offers four. A 2022/23 handover would be right-looking numbers off the wrong table, typed by the subbie into a real return, with nothing on screen to reveal it — and unlike the paper route there is no wrong-year form to notice. The branch therefore sits AFTER every existing check in [app/api/prepared-return/route.ts](../../app/api/prepared-return/route.ts), and `describe.each(["pdf", "boxes"])` in its test asserts both formats refuse identically. Rich's own scope note is the general rule: the constraint is the taxpayer's circumstances, not the medium.
```

- [ ] **Step 3: Update CLAUDE.md's filing section**

In `CLAUDE.md`, under the HMRC/paper-post material, record that the flow now ends in a **route
choice**: the printed SA100 + SA103S (31 October) or the box-by-box online handover (31
January, `?format=boxes` → `lib/filing/online-handover.ts`), both from the same
`prepareSa103sReturn` call and behind the same `PAPER_POST_FLOW_ENABLED` gate with no second
flag. State that the handover sends **no identity or bank detail to the browser** and that the
module's return value is an allow-list for that reason.

- [ ] **Step 4: Verify the docs claim nothing false**

Run: `npm run lint`
Expected: green. Then re-read each edited passage against the code you actually wrote —
particularly that no doc says the online route has its own flag.

- [ ] **Step 5: Commit**

```bash
git add .claude/rules/analytics-events.md .claude/rules/filing.md CLAUDE.md
git commit -m "docs(filing): record the online handover route and its tax-year trap"
```

---

### Task 10: Ship it

- [ ] **Step 1: Full gauntlet**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all green. Every count should be at or above the baseline of 2005 tests in 138 files.

- [ ] **Step 2: Cloudflare worker bundle**

Server code changed (the route), so validate the worker bundle.

Run: `npm run preview`
Expected: builds and boots. If you are in a git worktree, run `npm ci` there first — Turbopack
will not resolve from the parent checkout. If `cloudflare-env.d.ts` was regenerated at any
point and the build now fails at `PrepareReturnForm.tsx` with `Response.json()` returning
`unknown`, delete that file to recover.

- [ ] **Step 3: Manual check of the happy path**

Run `npm run dev` with `PAPER_POST_FLOW_ENABLED="true"` in `.dev.vars`, run the calculator with
a real expenses figure, confirm the declaration, fill the form, and confirm: the choice screen
appears, the online route lists both groups, a money row copies bare digits, a date row has no
copy button, and the PDF still downloads with 11 pages.

- [ ] **Step 4: Open the PR**

```bash
git push -u origin feature/online-filing-handover
gh pr create --base develop \
  --title "feat(filing): hand the subbie their figures box by box to file online" \
  --body "…"
```

The title **is** the squashed commit message, so it must be a Conventional Commit. In the body,
state plainly that this rides `PAPER_POST_FLOW_ENABLED` — already on in staging **and**
production — so it reaches real customers on merge with no staging-only window, and that the
copy and the box rows therefore want a careful read.

---

## Self-Review

**Spec coverage:**

| Spec section | Task |
| --- | --- |
| New module `lib/filing/online-handover.ts` | 2 |
| `SA103S_DETAIL_BOX_MAP` for boxes 1/2/5Q/6Q/7/8 | 1 |
| `?format=boxes` after all validation | 3 |
| Copy buttons only on money rows | 2 (action kinds), 5 (render + test) |
| Absent box 28/31 → "leave blank", never `0` | 2, 5 |
| No identity rows, no SA110 figure | 2 (allow-list + test), 3 (route test) |
| Handwritten branch omits the business group | 2 |
| Submit change: one validated submit, then the choice | 7 |
| Refusals identical, parameterised over formats | 3 |
| Copy: 31 January / 31 October, non-agent line, gov.uk link, no fabricated lead time | 5, 6 |
| Analytics `filing_route_chosen`, bare payload | 8 |
| Rides `PAPER_POST_FLOW_ENABLED`, no new flag | Global Constraints; asserted by Task 3's dark-flow test |
| Testing plan (pure / route / component) | 2, 3, 5, 6, 7, 8 |

No spec requirement is unassigned.

**Placeholder scan:** the only `…` placeholders left are three that are deliberate and named as
such: the `personal` block moved verbatim in Task 7 Step 3, the `fillAndSubmit` helper that must
be built from the test file's existing helpers rather than duplicated, and the PR body. Each
says exactly what to do and where to read it from.

**Type consistency:** `onlineHandoverFrom` / `OnlineHandover` / `HandoverRow` / `HandoverAction`
are used with the same names and shapes in Tasks 2, 3, 5 and 7. `Sa103sDetailBoxKey`'s six keys
(Task 1) match the six `detail(...)` lookups in Task 2. `OnlineHandoverView`'s props
(`handover`, `onBack`) match its call site in Task 7. `FilingRouteChoice`'s five props match
Task 7's usage. `onRouteChosen` has the same `(route: "online" | "post") => void` signature in
Tasks 7 and 8.
