/**
 * ============================================================================
 *  SA100 PAGE TR 2 — PLAIN-ENGLISH HINTS — SIGN-OFF GATE
 * ============================================================================
 *
 *  One short hint under each of the nine TR2 questions, because HMRC's own
 *  headings are unreadable to the people answering them: "Trusts etc" and
 *  "Residence and foreign income and gains (FIG) regime etc" mean nothing to a
 *  groundworker, and "UK property" reads as "do you own a house" to a subbie who
 *  lets out a room.
 *
 *  ⚠️ WHY THIS IS GATED, AND WHY THE GATE IS NOT CEREMONY. A misread question
 *  produces a wrong answer on a return the subbie SIGNS. That is the same defect
 *  as the blanket "No" that PR #213 shipped and Aaron overruled on 6 Aug 2026 —
 *  only relocated from us to the customer — and it renders perfectly either way.
 *  A hint that oversimplifies does not make that problem smaller; it CAUSES it.
 *  So these are regulated customer-facing copy and follow the same default-closed
 *  posture as every other unsigned regulated figure or wording in this repo
 *  (RATES_SIGNED_OFF in config/trade-rates.ts, SA110_BOXES_SIGNED_OFF,
 *  SECOND_CHECK_SIGNED_OFF).
 *
 *  WHO ASKED FOR THEM. Aaron, 2026-08-10: "Yes plain English hint below, use ai
 *  to write. I can check when I'm back." So the drafting is delegated to us and
 *  the REVIEW is the sign-off — the constraint is not "do not write it", it is
 *  "do not ship it before he has seen it".
 *
 *  THE HEADINGS ARE UNCHANGED. `SA100_TR2_QUESTIONS` still carries HMRC's exact
 *  printed wording and still asks the question; these are secondary text beneath
 *  it. Paraphrasing a tax question changes what is being asked, and the subbie is
 *  matching what they read here against the form in their hand.
 *
 *  DRAFTING RULES THESE FOLLOW, so a later edit does not quietly break them:
 *   1. Name the thing a subbie would actually have, not the tax concept.
 *   2. Correct the specific misread the heading invites, where there is one
 *      (CIS work is self-employment; sharing a site is not a partnership).
 *   3. Never tell them what to answer. Where a factual anchor helps, give the
 *      typical case ("most subbies doing only CIS work answer No") rather than
 *      an instruction.
 *   4. Prefer over-blocking to under-blocking. A wrong Yes sends someone to an
 *      accountant; a wrong No puts a false statement on a signed return.
 */

import type { Sa100Tr2QuestionKey } from "@/config/hmrc-pdf-layout";

/**
 * Sign-off gate. While `false` no hint renders and the form looks exactly as it
 * does today — HMRC's headings alone, which is the state Aaron has already seen.
 *
 * Flip to `true` in ONE line once he has reviewed the nine strings below, and
 * record the date and his words here, the way the other gates in `config/` do.
 *
 * ⛔ NOT SIGNED OFF as of 2026-08-13. Drafted for his review, merged closed so
 * the copy is reviewable in place rather than living in a chat thread.
 */
export const TR2_HINTS_SIGNED_OFF = false;

/**
 * The nine hints, keyed by question.
 *
 * A `Record` on the key union, so adding a question to `SA100_TR2_QUESTIONS`
 * without writing its hint is a compile error rather than one silently bare row
 * among nine annotated ones.
 */
export const SA100_TR2_HINTS: Record<Sa100Tr2QuestionKey, string> = {
  // The misread that matters most: tax was deducted from their payments, so many
  // subbies believe they were employed. Naming the paperwork (payslips, P60/P45)
  // gives them something to check rather than a definition to interpret.
  employment:
    "Yes if you also had a job with an employer at any point in the year — the kind with payslips and a P60 or P45. Your CIS work is not a job, even though tax was taken off.",

  // The one question that must be Yes for the flow to continue, so the hint says
  // why it is Yes rather than instructing them to pick it.
  selfEmployment:
    "Your CIS work counts as self-employment: you work for yourself and the contractor takes tax off before paying you. This is the question your return is built on.",

  // "Partnership" has a precise legal meaning and an obvious wrong reading — most
  // subbies work alongside other subbies every day.
  partnership:
    "Yes only if you are formally in business with someone as a partnership, and get a partnership statement each tax year. Working on the same site as other subcontractors is not a partnership.",

  // Reads as "do you own a house". The examples are the point.
  ukProperty:
    "Yes if you were paid rent for property or land in the UK — including a lodger, a room let out, or a holiday let. Simply living in your own home is not income.",

  foreign:
    "Yes if you had money from outside the UK — working abroad, a property in another country, an overseas pension, or interest from a foreign bank account.",

  // The hardest of the nine. The last sentence is the useful part: it gives a
  // test they can actually apply, because being a beneficiary is something you
  // are told about.
  trusts:
    "Yes if money or property came to you from a trust, a settlement, or the estate of someone who has died. This is rare — if nobody has ever told you that you are a beneficiary of one, it is No.",

  // Deliberately names the van and tools as NOT capital gains. They are plant and
  // machinery under the cash basis, so selling them is trading income, not a gain
  // (Aaron, 7 Aug 2026) — a subbie who answers Yes here would be blocked from a
  // return they are entitled to.
  capitalGains:
    "Yes if you sold or gave away something that had gone up in value — a second property, shares, or land. Selling your own home, your van or your tools does not count here.",

  // "FIG regime" is unreadable. Residence is the part a subbie can answer, and
  // arriving in or leaving the UK is what the FIG regime turns on anyway.
  residence:
    "Yes if you were not living in the UK for the whole tax year, or you moved to or from the UK during it. If you have lived and worked in the UK all year, it is No.",

  // Genuinely open-ended, so the honest hint names the sorts of thing it covers
  // and gives the typical case. Phrased as "have nothing to add" rather than
  // "answer No" on purpose — see drafting rule 3 and the test that enforces it.
  additionalInformation:
    "Yes if you have income or reliefs that the rest of the return does not cover — things like share schemes, certain lump sums, or losses carried over from earlier years. Most subcontractors doing only CIS work have nothing to add here.",
};

/**
 * The hint to show under a question, or `null` while the gate is closed.
 *
 * The single door — components read this rather than `SA100_TR2_HINTS` directly,
 * so opening the gate is one line and nothing can render unreviewed copy by
 * importing the map by mistake.
 */
export function tr2HintFor(key: Sa100Tr2QuestionKey): string | null {
  return TR2_HINTS_SIGNED_OFF ? SA100_TR2_HINTS[key] : null;
}
