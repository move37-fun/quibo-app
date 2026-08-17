/**
 * The box-by-box ONLINE handover — the same prepared figures, shaped for someone typing them
 * into their own HMRC account instead of posting a form.
 *
 * PURE and deterministic, like the rest of lib/filing/: no clock, no network, no I/O.
 *
 * IT READS `prepareSa103sReturn`'S OUTPUT AND COMPUTES NOTHING. That is the whole point —
 * Rich's scope reminder was "the figures presented must be the same ones the paper pack would
 * carry, from the same computation — not a second implementation that can drift". There is no
 * arithmetic here to drift: box values arrive already computed, and the rows themselves (number,
 * label, hint, order) are read from `SA103S_BOX_MAP` / `SA103S_DETAIL_BOX_MAP` rather than
 * restated — so the online surface cannot fall behind the printed one when a box is added.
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
  /**
   * Every money box in `SA103S_BOX_MAP`, in the map's own reading order (9, 20, 21, 25, 28,
   * 31, 38 today). DERIVED from the map rather than listed here, so a box added there appears
   * in the online handover as well as on the printed form.
   */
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

  // Money rows: the ROWS come from SA103S_BOX_MAP (box, label and hint), the VALUES from
  // `prepared.sa103s`, which is itself built from that same map. Iterating the map rather
  // than a literal list of box numbers is what stops the two surfaces drifting: add a box to
  // the map and it appears here as well as on the printed form, instead of an online-filed
  // return quietly missing a box the paper subbie gets. Box 25 (a car claimed on actual costs)
  // is exactly that case, and it needed no change here — it arrived through the map.
  //
  // The HINT is carried for the same reason it exists on HmrcBoxGuide's rows: boxes 21, 28 and
  // 31 are the SAME figure on this route, and the hint ("the same figure as box 21…") is the
  // only thing on screen saying so. Without it a subbie reads three identical amounts under
  // three bare form labels and can add them up into a wrong return.
  //
  // A box the form wants only when positive is ABSENT from `sa103s`, and that absence becomes
  // the "leave it blank" instruction rather than a zero.
  const present = new Map(sa103s.map((b) => [b.box, b]));
  const figures: HandoverRow[] = SA103S_BOX_MAP.map((entry) => {
    const filled = present.get(entry.box);
    return {
      box: entry.box,
      label: entry.label,
      hint: entry.hint,
      action: filled
        ? {
            kind: "copy",
            display: formatGBP(filled.value),
            // Bare digits: no "£", no thousands separator. Whole pounds already.
            copyValue: String(filled.value),
          }
        : { kind: "blank" },
    };
  });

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
