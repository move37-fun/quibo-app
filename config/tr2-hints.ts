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
 *   5. NEVER state a definitive No where an exception can exist. Aaron,
 *      2026-08-18: a hint should help them "recognise whether something might
 *      apply, rather than make a definitive tax decision for them where there can
 *      be exceptions", and "'likely No' or 'ask us' is safer than stating
 *      categorically that the answer is No". This is why hints 4, 5, 6, 7 and 8
 *      end in "ask us", and it QUALIFIES rule 3: where the typical case is not
 *      universal, give it as "likely" and offer the way out. It also overrides
 *      reasoning back from a settled tax rule to an absolute sentence — see the
 *      note on `capitalGains`, where the cash basis is settled and the categorical
 *      wording still had to go.
 *
 *  REVIEWED 2026-08-18, AND SEVEN OF THE NINE CHANGED. Aaron: "the approach is
 *  good and they read well overall. A few changes before they go live." Only
 *  `selfEmployment` and `partnership` stand as originally drafted ("happy with
 *  this as written"); every other string in this file is now his wording, and the
 *  three assertions in the test file that pinned the old editorial choices were
 *  replaced rather than deleted, so the reason they went is in the suite.
 *
 *  THE GATE IS NOW OPEN — 2026-08-21. His review was the sign-off condition and
 *  it is met, so these hints render to customers. The flip was kept as its own
 *  change rather than riding along with the copy edit that took his wording
 *  (PR #339, merged 2026-08-19), so a customer-facing go-live for regulated copy
 *  is reviewable on its own — which is also why it did not happen that day.
 */

import type { Sa100Tr2QuestionKey } from "@/config/hmrc-pdf-layout";

/**
 * Sign-off gate. While `false` no hint renders and the form shows HMRC's headings
 * alone; while `true` every string below is secondary text on a return the subbie
 * SIGNS — so this one line stays the rollback if any of them turns out wrong.
 *
 * ✅ SIGNED OFF 2026-08-18 by Aaron (ABLM), reviewing the nine strings below:
 * "the approach is good and they read well overall. A few changes before they go
 * live." Seven of the nine are his own replacement wording, quoted verbatim in
 * that reply; `selfEmployment` and `partnership` are "happy with this as
 * written". Opened 2026-08-21, once all seven were in (PR #339).
 */
export const TR2_HINTS_SIGNED_OFF = true;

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
  //
  // Aaron changed the LAST SENTENCE only (2026-08-18): "I'd change the last
  // sentence slightly so we don't say CIS work is 'not a job'". The correction is
  // the same — a Yes here needs SA102 pages this flow cannot produce — but it now
  // works by pointing at where the work DOES go, rather than by denying it is a
  // job, which is a claim we never needed to make.
  employment:
    "Yes if you also had a job with an employer at any point in the year — the kind with payslips and a P60 or P45. Your CIS subcontracting work goes under self-employment instead, even though tax was deducted from your payments.",

  // The one question that must be Yes for the flow to continue, so the hint says
  // why it is Yes rather than instructing them to pick it.
  selfEmployment:
    "Your CIS work counts as self-employment: you work for yourself and the contractor takes tax off before paying you. This is the question your return is built on.",

  // "Partnership" has a precise legal meaning and an obvious wrong reading — most
  // subbies work alongside other subbies every day.
  partnership:
    "Yes only if you are formally in business with someone as a partnership, and get a partnership statement each tax year. Working on the same site as other subcontractors is not a partnership.",

  // Reads as "do you own a house". The examples are the point.
  //
  // Softened by Aaron (2026-08-18) — "I'd make this slightly less definitive". The
  // old closing line ("Simply living in your own home is not income") stated a
  // rule; his keeps the same steer but ends in a way out, because whether a given
  // property receipt belongs on the return is not always obvious.
  ukProperty:
    "Yes if you received income from property or land in the UK — for example, from renting out a house, flat, room or other property. Simply living in your own home does not count. If you're unsure whether your property income needs to go on the return, ask us.",

  // Softened for the same reason, in his words: "again, just soften it slightly".
  // The exceptions he has in mind are real and not enumerable in a hint, so the
  // hint stops trying and says so.
  foreign:
    "Yes if you had foreign income — for example, income from working abroad, property in another country, an overseas pension or interest from a foreign bank account. There are some exceptions, so if you had any income from outside the UK and are unsure, ask us.",

  // The hardest of the nine, and the one Aaron rewrote most firmly.
  //
  // The old closing line offered a test — "if nobody has ever told you that you
  // are a beneficiary of one, it is No" — on the reasoning that being a
  // beneficiary is something you get told about. He rejected exactly that
  // (2026-08-18): "I don't want us saying it is definitely No based on an
  // assumption." A test that is usually right still produces a definitive wrong
  // answer on a signed return when it is not, so it is now "likely" plus a way
  // out. See drafting rule 5.
  trusts:
    "Yes if you received income from a trust, settlement, or the estate of someone who has died. This is uncommon, so if none of those sound familiar it is likely to be No. If you're unsure, ask us.",

  // ⚠️ THIS HINT USED TO NAME THE VAN AND TOOLS AS CATEGORICALLY NOT CAPITAL
  // GAINS, on the reasoning that under the cash basis (Aaron, 7 Aug 2026) they are
  // plant and machinery, so selling them is trading income rather than a gain —
  // and a subbie who answered Yes would be blocked from a return they can have.
  //
  // Aaron overruled the PHRASING, not the tax (2026-08-18): "I don't want us
  // categorically saying that vans and tools do not count, as there can be
  // exceptions depending on the circumstances." So the cash-basis ruling does NOT
  // license an absolute statement here, and a later editor should not reinstate
  // one by reasoning back from it. The disposal of previously-expensed kit is
  // still handled as trading income elsewhere (config/disposal.ts) — that is where
  // the cash-basis consequence belongs, not in a hint that must cover every case.
  capitalGains:
    "Yes if you sold, gave away or otherwise disposed of something that may have made a taxable gain — for example, a second property, shares or land. Selling your own home or business equipment does not automatically mean you need these pages. If you sold something valuable and are unsure, ask us.",

  // "FIG regime" is unreadable, and the old hint dealt with that by reducing the
  // question to where they lived. Aaron: "this needs changing because it is
  // broader than simply whether they lived in the UK for the whole year."
  //
  // So the hint now NAMES the FIG regime rather than hiding it, and lists the
  // cases that reach this page — including arriving in the UK after living
  // abroad, which the old wording missed entirely. Longer on purpose: the
  // alternative was short and wrong.
  residence:
    "Yes may apply if you were not UK resident for the whole tax year, moved to or from the UK, had recently become UK resident after living abroad, or may be eligible for the foreign income and gains (FIG) regime. If any of these apply, or you're unsure about your UK residence, ask us.",

  // Genuinely open-ended, so the honest hint names the sorts of thing it covers
  // and gives the typical case. Phrased as "will not need this section" rather
  // than "answer No" on purpose — see drafting rule 3 and the test that enforces
  // it. Aaron amended the examples (2026-08-18), adding pension tax charges and
  // narrowing "most subcontractors" to those with straightforward CIS income.
  additionalInformation:
    "Yes if you have less common types of income, tax reliefs or other information that the main return does not cover — for example, certain lump sums, share schemes, losses from earlier years or some pension tax charges. Most subcontractors with straightforward CIS income will not need this section.",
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
