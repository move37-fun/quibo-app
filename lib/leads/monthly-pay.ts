import { parseMoney } from "@/lib/format";

/**
 * Parse the declared monthly pay, which a capture surface may not ask at all.
 *
 * Extracted from app/api/leads/from-lead-form/route.ts (moved verbatim) so that
 * route and app/api/leads/route.ts share one definition of what a valid figure
 * is — the two capture paths (the Facebook lead form and the calculator's own
 * capture step) must not be able to disagree.
 *
 * `undefined` for an absent or blank value — the earnings question is newer than
 * either route, so a submission with no figure is legitimate and downstream
 * surfaces (the estimate page) ask the question themselves in that case.
 *
 * A PRESENT BUT UNUSABLE VALUE IS REFUSED, never dropped. Dropping it would
 * capture the lead and silently say nothing about money — the entire premise of
 * the campaign — with nothing anywhere reporting it. Refusing is safe to retry
 * because this runs before any insert, so the caller can fix the value and
 * resubmit.
 *
 * ⚠️ A JSON NUMBER IS ACCEPTED HERE, WHICH IS THE OPPOSITE OF THE `mobile` RULE
 * in the lead-form route, and the asymmetry is deliberate rather than an
 * oversight. A numeric phone cell has already LOST information in the
 * spreadsheet — Google Sheets parses a leading "+" as a formula, so
 * `+447911...` arrives as a bare number and the "+" cannot be recovered —
 * which is why that field refuses a number outright. A money cell formatted as
 * a number has lost nothing: 3000 and "3,000" are the same figure. Refusing
 * numbers here would reject the sheet's most natural formatting for the one
 * field it is most likely to apply it to.
 *
 * Non-positive is refused rather than stored: it cannot produce an estimate,
 * and a stored 0 would be indistinguishable from a real declaration of
 * nothing. No upper bound, because a large figure is a HANDLED outcome and not
 * an error — from £6,000 a month the gross-up crosses the £90k VAT threshold
 * and the estimate page shows that gate, which offers a human.
 */
export function parsedMonthlyPay(
  v: unknown,
): { ok: true; value?: number } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true };
  if (typeof v === "string" && v.trim().length === 0) return { ok: true };

  // parseMoney is the single source of truth for what a valid figure is, and it is
  // what the calculator's own monthly field is read through — so a sheet value and a
  // typed value can never be judged by two different rules.
  const parsed =
    typeof v === "number" ? v : typeof v === "string" ? parseMoney(v) : null;

  if (parsed === null || !Number.isFinite(parsed)) {
    return {
      ok: false,
      error:
        "monthlyPay must be a money figure: check the sheet cell's formatting.",
    };
  }
  if (parsed <= 0) {
    return { ok: false, error: "monthlyPay must be more than zero." };
  }
  return { ok: true, value: parsed };
}
