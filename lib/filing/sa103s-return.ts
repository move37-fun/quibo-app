/**
 * SA100 + SA103S paper-return GENERATOR (engine only).
 *
 * Turns a set of real figures + the taxpayer's personal details into a prepared SA100 tax
 * return with its SA103S (Self-employment, short) supplementary pages populated. This is
 * the software-not-agent position: Quibo PREPARES the figures; the subbie CHECKS, SIGNS and
 * POSTS the return themselves. We never file, and the refund goes to their own bank.
 *
 * ── Hard constraints this module upholds ──────────────────────────────────────────────
 * - PURE + side-effect-free: no Supabase, no env, no network, no `Date.now()`. Everything
 *   it needs is a parameter. Deterministic — same input, same output.
 * - COLLECTS/STORES NO PII: personal details arrive as function parameters. Nothing here
 *   reads a store or writes one. They are collected by components/file-help/PrepareReturnForm
 *   and sent in ONE request to app/api/prepared-return, which is stateless — the details are
 *   never persisted, never logged and never sent to analytics.
 * - SINGLE SOURCE OF TRUTH for the boxes: box numbers/labels come from `SA103S_BOX_MAP` and
 *   the arithmetic (incl. box 21 = box 9 − box 20) from `computeSa103sBoxes`, both in
 *   config/hmrc-boxes.ts. Nothing is re-hard-coded here.
 *
 * Output is a structured `PreparedReturn` consumed by two renderers: `renderPreparedReturnHtml`
 * here (a print-ready A4 preparation aid) and lib/filing/sa103s-pdf.ts, which fills the real
 * official HMRC templates. Placement onto those templates is regulated, Aaron-owned content
 * and lives in config/hmrc-pdf-layout.ts behind `SA103S_PDF_LAYOUT_SIGNED_OFF`.
 */

import { DECLARATION_VERSION } from "@/config/declaration";
import {
  computeSa103sBoxes,
  SA_ONLINE_FILING_DEADLINE,
  SA_PAPER_FILING_DEADLINE,
  SA103S_BOX_MAP,
  SA103S_CASH_BASIS_EMPTY_BOXES,
  SA103S_TAX_YEAR_END,
  type Sa103sBoxKey,
  type Sa103sFigures,
} from "@/config/hmrc-boxes";
import {
  SA100_TR2_QUESTIONS,
  SA103S_LAYOUT_SIGNED_OFF_BOXES,
  type Sa100Tr2QuestionKey,
} from "@/config/hmrc-pdf-layout";
import { computeSa110Figures, type Sa110Figures } from "@/config/sa110-boxes";
import type { TaxRegion } from "@/config/tax-rates";
import { formatGBP } from "@/lib/format";

/** Real filing figures for the return. Reuses the box-config figure shape (the SSOT). */
export type FilingFigures = Sa103sFigures;

/** A UK postal address for the SA100 taxpayer section. */
export interface FilingAddress {
  line1: string;
  line2?: string;
  town: string;
  postcode: string;
}

/**
 * Where HMRC should pay a refund — SA100 boxes 4 to 7. OPTIONAL end to end: a subbie who
 * would rather not hand over account details leaves this out entirely and HMRC repays another
 * way, so every consumer must treat it as absent-by-default. Partially-filled is rejected at
 * the route, so if this object exists all four values are present.
 *
 * `sortCode` and `accountNumber` are STRINGS, never numbers — "004455" and "01234567" both
 * have significant leading zeros that a numeric type would silently destroy.
 */
export interface FilingBankDetails {
  /** Name of the bank or building society (box 4). */
  bankName: string;
  /** Name of the account holder (box 5). */
  accountHolder: string;
  /** Branch sort code, exactly 6 digits, no separators (box 6). */
  sortCode: string;
  /** Account number, exactly 8 digits (box 7). */
  accountNumber: string;
}

/**
 * The subbie's answers to SA103S boxes 5Q and 6Q, plus the dates a "Yes" requires (boxes 5
 * and 6). REQUIRED, not optional: the form prints "you must put 'X' in one box" against each
 * question, so there is no "unanswered" state that produces a complete return — and defaulting
 * silently to No would put a false statement ("I did not start trading this year") on a return
 * the subbie signs. An omitted answer is therefore a compile error here and a 400 at the route.
 *
 * Most subbies traded the whole year and answer No to both (Aaron), which leaves boxes 5 and 6
 * blank — that is the common case, not a special one.
 */
export interface FilingTradingPeriod {
  /** Box 5Q — did this business start after 5 April 2025? */
  startedInYear: boolean;
  /** Box 5 — ISO "YYYY-MM-DD" date the business started. Present iff `startedInYear`. */
  startDate?: string;
  /** Box 6Q — did this business cease before 6 April 2026? */
  ceasedInYear: boolean;
  /** Box 6 — ISO "YYYY-MM-DD" final date of trading. Present iff `ceasedInYear`. */
  ceaseDate?: string;
}

/**
 * The subbie's own answers to the nine TR2 questions ("What makes up your tax return").
 *
 * REQUIRED, and a `Record` over the canonical question list rather than a hand-written
 * interface: adding a question to `SA100_TR2_QUESTIONS` becomes a compile error at every
 * construction site, which is the only way a new question cannot be silently left unanswered.
 *
 * WHY THESE ARE ASKED AT ALL. PR #213 answered them for the subbie — "No" to everything except
 * Self-employment — because Aaron said on 5 Aug 2026 that a blank question risks the return
 * being queried. He overruled that on 6 Aug 2026 once the consequence was put to him: "We need
 * to ask the client and anything other than a no at this stage we cannot proceed. (We can add
 * these later)." A blanket No is a statement the subbie never made, on a return they sign —
 * and for anyone with a PAYE job alongside their CIS work, question 1 is truthfully Yes and
 * needs SA102 pages this flow does not produce. Same shape as the 5Q/6Q trap: an unanswered
 * question and a defaulted answer are different things on a signed form.
 */
export type FilingSupplementaryPages = Record<Sa100Tr2QuestionKey, boolean>;

/**
 * The TR2 answers that make a return we CANNOT produce, named as the form names them — empty
 * when the return is supported.
 *
 * This is a STOP condition, not a warning. Aaron's words are "we cannot proceed", so the route
 * refuses rather than generating a return with pages missing. Exactly one answer set is
 * supported: Self-employment Yes (the pack encloses one SA103S) and every other question No.
 *
 * A "No" to Self-employment blocks too, and that is not symmetry for its own sake: this flow
 * encloses self-employment pages, so a No means the subbie is on the wrong route entirely and
 * we would be enclosing SA103S for someone who just told us they were not self-employed.
 *
 * Returned in the form's own question order so the message reads down the page the subbie is
 * looking at, rather than in whatever order the object happened to be built.
 */
function unsupportedSupplementaryQuestions(answers: FilingSupplementaryPages) {
  return SA100_TR2_QUESTIONS.filter(({ key }) =>
    key === "selfEmployment" ? !answers[key] : answers[key],
  );
}

export function unsupportedSupplementaryPages(
  answers: FilingSupplementaryPages,
): readonly string[] {
  return unsupportedSupplementaryQuestions(answers).map(({ label }) => label);
}

/**
 * The same blocking questions as STABLE KEYS rather than printed labels.
 *
 * Labels are HMRC's form wording and are what the customer must read; keys are
 * what we RECORD. Aaron's reason for recording them at all (2026-08-10) is that
 * the count by blocking question is the build-priority signal for which return
 * segment to add next — and a count grouped by a label would re-bucket itself
 * the moment HMRC rewords a question or we re-word it for them.
 *
 * Derived from the SAME filter as the labels, so the two can never disagree
 * about which questions blocked a return.
 */
export function unsupportedSupplementaryPageKeys(
  answers: FilingSupplementaryPages,
): readonly Sa100Tr2QuestionKey[] {
  return unsupportedSupplementaryQuestions(answers).map(({ key }) => key);
}

/**
 * Where a subbie whose return we cannot prepare should go next. Repeated in the site's legal
 * pages rather than shared from a constant, so it is spelled out here too rather than imported
 * from a page component.
 */
const OPS_CONTACT_EMAIL = "hello@quibo.co.uk";

/**
 * The customer-facing refusal, given the labels `unsupportedSupplementaryPages` returned.
 *
 * ONE wording, used by both the client form and the API route, so the two cannot drift into
 * telling the same subbie different things. It has four jobs, and each is load-bearing:
 * name the answer that blocked the return (otherwise they cannot tell what to fix), offer the
 * manual route in Aaron's reviewed words, give an actual address to send details to (this is a
 * dead end mid-flow for someone who still has a return to file), and say plainly not to change
 * the answers — because the one thing a refusal without that sentence teaches is that answering
 * "No" makes the software work.
 *
 * ⚠️ THE OFFER IS DELIBERATELY CONDITIONAL, AND THE WORD "FREE" MUST NOT APPEAR.
 *
 * Aaron supplied this wording on 2026-08-18, and what it does NOT say is the point of it:
 *   "Your tax return needs some additional information that our standard CIS service doesn't
 *    currently cover. We may still be able to help you complete your return manually. Send us
 *    your details and we'll review what's needed and confirm whether we can help"
 *
 * It commits us to REVIEWING and confirming, never to preparing anything, and it is silent on
 * price. Both silences are correct:
 *
 *  - He expects some segments never to be built. His build ruling the same day was "Flat no
 *    for; 3,5,6,7 and 8" — partnership, foreign, trusts, capital gains and residence are a
 *    permanent no whatever the volume — so a promise to prepare would be one we could not keep
 *    for most of the people who read this.
 *  - His earlier aside, "we offer to prepare for free if they wait while we build the segment"
 *    (2026-08-10), was a suggestion in passing and NOT the reviewed copy. Free preparation is a
 *    cost and a promise, which makes it Rich's decision rather than the accountant's. Do not
 *    add it here on the strength of that line; a test pins its absence.
 */
export function unsupportedSupplementaryPagesMessage(
  unsupported: readonly string[],
): string {
  return (
    // His first sentence, verbatim. Note it says the SERVICE does not cover this, not that we
    // cannot help — the difference is the whole offer.
    "Your tax return needs some additional information that our standard CIS service doesn't " +
    "currently cover. " +
    // Ours, and necessary: his wording never names the blocking answer, and without it the
    // subbie cannot tell us — or an accountant — what the actual problem is.
    `That's because of your answer to: ${unsupported.join(", ")}. ` +
    // His second and third sentences, verbatim, with the address appended because "send us your
    // details" is an instruction with no route in his copy.
    "We may still be able to help you complete your return manually. Send us your details and " +
    `we'll review what's needed and confirm whether we can help: email ${OPS_CONTACT_EMAIL}. ` +
    // Predates the offer and outlives it. A softer refusal that dangles help is exactly the
    // screen that teaches people to answer No until the software relents.
    "Don't change your answers to get past this: they need to be true on the return you sign."
  );
}

/**
 * Whether the taxpayer's identifying details are PRINTED by us or left blank for them to write
 * in by hand.
 *
 * Aaron gave both routes on 5 Aug 2026: "These need to be collected from the subcontractor and
 * printed, or if you intend them to be hand-written, the cover page needs to say so explicitly."
 *
 * `handwritten` exists because the alternative is worse than blank. Generating a return for
 * someone whose UTR we do not hold means substituting a placeholder, and a placeholder renders
 * exactly as convincingly as the real thing — which is how the 4 Aug review copy went to Aaron
 * carrying Andrew Bain's figures on the staging sample's identity, right down to a bank account
 * that was not his in the repayment boxes. A blank box is self-evidently unfinished; a wrong one
 * is not.
 */
export type FilingIdentifierMode = "printed" | "handwritten";

/** The parts of a return we can fill in without knowing who the taxpayer is. */
interface FilingCommonDetails {
  /** Taxpayer's full name as it should appear on the return. */
  fullName: string;
  /**
   * What the subbie does, for SA103S box 1 "Description of business" (e.g. "Plumber").
   * Defaults from the calculator's trade and is editable, because the generic "other" trade
   * would otherwise describe every subbie as "Subcontractor".
   */
  businessDescription: string;
  /** Tax year the return is for, e.g. "2025-26". */
  taxYear: string;
  /**
   * Which income tax regime the taxpayer falls under. REQUIRED — see `Sa110Input`
   * in config/sa110-boxes.ts for why there is no default: it drives the SA110 tax
   * figures on a return the subbie signs and posts.
   *
   * Note this changes no BOX on the form. HMRC derives Scottish taxpayer status
   * from the address it holds, so there is nothing to tick — it only has to be
   * right in the arithmetic.
   */
  region: TaxRegion;
}

/**
 * Personal details the SA100 needs. Supplied as parameters ONLY — this module never collects,
 * fetches or stores them. See the file header re: PII handling.
 *
 * A DISCRIMINATED UNION rather than a set of optional fields, deliberately. With `utr?: string`
 * a caller could omit the UTR while still claiming a printed return and nothing would complain;
 * here the identifiers exist if and only if the mode says they do, so "printed but missing the
 * UTR" is not a state that can be constructed. Every consumer must narrow on `identifiers`
 * before it can read one, which is the same compile-error-forcing idiom `Reconciled<T>` and
 * `Proposal`/`Confirmed` already use in this repo.
 */
export type FilingPersonalDetails =
  | (FilingCommonDetails & {
      identifiers: "printed";
      /** 10-digit Unique Taxpayer Reference. */
      utr: string;
      /** National Insurance number. */
      nino: string;
      /**
       * Date of birth as an ISO calendar date, "YYYY-MM-DD" (SA100 box 1). Stored ISO and
       * reformatted to the form's DD MM YYYY comb at draw time, so the wire format carries no
       * day/month ambiguity. Validated as a real calendar date by the route.
       */
      dateOfBirth: string;
      /** Correspondence address. */
      address: FilingAddress;
      /**
       * SA103S box 2 — "Postcode of your business address". REQUIRED on this route: the form
       * prints the box and HMRC expects it, so an omission is an incomplete return.
       *
       * Collected as its own question rather than copied from `address.postcode`, because Aaron
       * asked for it as one ("please add that as a question too") and a subbie's business
       * address is not necessarily their home. The UI prefills it from the correspondence
       * postcode, which keeps it one keystroke for the common case while still making it an
       * answer they gave.
       */
      businessPostcode: string;
      /** SA103S boxes 5Q/6Q and their dates — required, see FilingTradingPeriod. */
      trading: FilingTradingPeriod;
      /** The nine TR2 answers — required, see FilingSupplementaryPages. */
      supplementaryPages: FilingSupplementaryPages;
      /** Optional repayment destination — omitted when the subbie declines to give it. */
      bankDetails?: FilingBankDetails;
    })
  /**
   * Nothing beyond the common fields. The trading period is absent too, and that is not an
   * oversight: 5Q/6Q are questions only the subbie can answer, and box 7's accounting date is
   * derived from 6Q, so a route that does not ask them cannot print either. They join the
   * handwriting list on the cover sheet.
   *
   * The TR2 answers are absent for exactly the same reason, and this route is where the STOP
   * condition has to be copy rather than code: nothing server-side can refuse a Yes the subbie
   * writes in by hand, so HANDWRITTEN_POST_CHECKLIST carries it as an instruction to stop and
   * contact us.
   */
  | (FilingCommonDetails & { identifiers: "handwritten" });

/** Everything the generator needs — all real, all passed in. */
export interface Sa103sReturnInput {
  figures: FilingFigures;
  personal: FilingPersonalDetails;
  /**
   * The boxes whose PDF coordinates are signed off. Defaults to
   * `SA103S_LAYOUT_SIGNED_OFF_BOXES`; a value for any box outside this list is REFUSED (see
   * the layout invariant below).
   *
   * An input rather than a module-level read so a test can pass `[]` and exercise the refusal
   * without mutating module state — the same reason `accountingDateFor` takes `taxYearEnd`.
   * Production callers never pass it.
   */
  signedOffBoxes?: readonly Sa103sBoxKey[];
}

/**
 * Box number → its `Sa103sBoxKey`, derived from `SA103S_BOX_MAP` — which already carries BOTH
 * on every entry. Never a hand-maintained second table: a duplicate mapping is exactly the
 * drift SA103S_BOX_MAP exists to prevent, and a box wired to the wrong key would look up the
 * wrong comb and print a figure into another box's cells.
 */
const KEY_BY_BOX: ReadonlyMap<string, Sa103sBoxKey> = new Map(
  SA103S_BOX_MAP.map((entry) => [entry.box, entry.key]),
);

/**
 * The key for a prepared box. Throws rather than returning undefined: every `PreparedBox` is
 * built from `SA103S_BOX_MAP`, so an unknown box number means the two have already diverged,
 * and failing loud beats treating it as unsigned (or, worse, as signed).
 */
function keyForBox(box: string): Sa103sBoxKey {
  const key = KEY_BY_BOX.get(box);
  if (!key) throw new Error(`No SA103S box key for box ${box}`);
  return key;
}

/** One populated SA103S box on the prepared return. */
export interface PreparedBox {
  /** SA103S box number, e.g. "20" (from SA103S_BOX_MAP). */
  box: string;
  /** Box label as printed on the form (from SA103S_BOX_MAP). */
  label: string;
  /** Whole-pound figure for the box. */
  value: number;
}

/** What the SA100 taxpayer section carries whichever route produced it. */
interface PreparedSa100Common {
  taxYear: string;
  fullName: string;
  /** SA103S box 1 "Description of business". */
  businessDescription: string;
  /** SA103S supplementary pages accompany this SA100. Always true for this flow. */
  sa103sEnclosed: true;
}

/**
 * The SA100 (main return) taxpayer section, populated.
 *
 * Mirrors `FilingPersonalDetails`'s union so the guarantee survives into the renderers: on the
 * handwritten route the identifier keys are ABSENT, not empty. Absence is what the PDF filler's
 * existing "absent ⇒ skip" branches already understand, so the boxes are left untouched rather
 * than drawn with an empty string.
 */
export type PreparedSa100 =
  | (PreparedSa100Common & {
      identifiers: "printed";
      utr: string;
      nino: string;
      /** ISO "YYYY-MM-DD" — see FilingPersonalDetails.dateOfBirth. */
      dateOfBirth: string;
      address: FilingAddress;
      /** SA103S box 2 "Postcode of your business address". */
      businessPostcode: string;
      /** SA103S boxes 5Q/6Q and their dates — see FilingTradingPeriod. */
      trading: FilingTradingPeriod;
      /**
       * The nine TR2 answers, as the subbie gave them. Carried through to the filler so the
       * ticks are drawn from an answer rather than from a constant — see
       * FilingSupplementaryPages and SA100_TR2_NO_TICKS.
       */
      supplementaryPages: FilingSupplementaryPages;
      /**
       * SA103S box 7, ISO "YYYY-MM-DD" — derived by `accountingDateFor`, never asked. The tax
       * year end normally; the box 6 final date of trading when the business ceased in the year.
       */
      accountingDate: string;
      /** Repayment destination, when the subbie chose to give one. */
      bankDetails?: FilingBankDetails;
    })
  | (PreparedSa100Common & { identifiers: "handwritten" });

/** The prepared return: SA100 taxpayer section + populated SA103S boxes + framing. */
export interface PreparedReturn {
  sa100: PreparedSa100;
  /**
   * SA103S boxes, in the box-map's reading order (9 → 20 → 21 → 25 → 28 → 31 → 38). A box whose
   * figure is not ours to print is OMITTED rather than zeroed — boxes 28/31 drop out when the
   * net profit isn't positive, because the form says to complete them only if it is, and box 25
   * drops out when there is no vehicle claim.
   */
  sa103s: PreparedBox[];
  /**
   * SA110 "Tax calculation summary" figures, in pounds AND PENCE.
   *
   * Always computed — it is pure arithmetic over figures already present — but only PRINTED when
   * `SA110_BOXES_SIGNED_OFF` is true, which gates whether the TC 1–2 pages are appended at all.
   * `renderPreparedReturnHtml` deliberately does NOT show these: the HTML aid is a check-list of
   * what we filled, and until Aaron confirms the box selection there is nothing to check against.
   */
  sa110: Sa110Figures;
  /** Plain-English notice: prepared for the subbie to check, sign and post themselves. */
  notice: string;
  /**
   * The version of the pre-submit declaration wording that governs this return. Referenced
   * from config/declaration.ts (DECLARATION_VERSION) — the wording itself is NOT reproduced
   * here, so the version-locked copy can never drift.
   */
  declarationVersion: string;
}

/**
 * Prepare-and-post framing. States plainly that Quibo prepared the figures and the subbie
 * is responsible for checking, signing and posting the return — the software-not-agent line.
 * This is NOT the version-locked declaration copy (that lives in config/declaration.ts and
 * is referenced by version only).
 */
export const PREPARE_AND_POST_NOTICE =
  "These figures have been prepared for you from the details you provided. Check every box " +
  "against your own records, then sign and post the return to HMRC yourself. Quibo does not " +
  "file on your behalf, and you remain responsible for the figures on your return.";

/**
 * The deadline line that opens BOTH cover-sheet checklists.
 *
 * WHY IT HAS TO BE ON THE PAPER. The route-choice screen already tells a subbie that
 * after the paper deadline a posted return counts as late and they would need to file
 * online instead. That warning exists on screen only and is gone the moment the tab
 * closes — while the pack it warned them about is sitting in their hands, undated. The
 * scenario the deadline work was about (download in December, post in January, £100
 * penalty) was therefore unmitigated on the one artefact that survives the session.
 *
 * BOTH DATES, not just the paper one. Naming only the paper deadline would tell someone
 * who has missed it that they are late without telling them what to do instead, which is
 * the more useful half — the online route stays open for another three months and is
 * reachable from the same prepared figures.
 *
 * THE DATES COME FROM CONFIG, NEVER A CLOCK. `lib/filing/` is pure and deterministic, so
 * there is no "is it past October yet" branch here and there must not be one: the module
 * cannot know when the subbie will actually post. The copy states what changes and lets
 * them apply it. Bump SA_PAPER_FILING_DEADLINE / SA_ONLINE_FILING_DEADLINE with the form
 * year — config/hmrc-boxes.test.ts asserts they track SA103S_TAX_YEAR_END.
 */
export const POST_BY_DEADLINE_ITEM =
  `Post it so HMRC receive it by ${SA_PAPER_FILING_DEADLINE}. Later counts as late ` +
  `(£100 minimum penalty). You would have to file online instead, by ` +
  `${SA_ONLINE_FILING_DEADLINE}.`;

/**
 * The steps only the subbie can do, printed on the generated PDF's cover sheet.
 *
 * HMRC will reject an unsigned return, and we deliberately never fill the box 22 signature or
 * its date — signing is the taxpayer's act, and pre-dating a return the subbie posts later
 * would be wrong. So the reminder has to travel with the paper: on-screen copy is gone the
 * moment they close the tab, and we also drop HMRC's own guidance sheet from the PDF.
 */
export const POST_CHECKLIST: readonly string[] = [
  // FIRST because it is the only item with a hard date on it, and the only one whose
  // cost is a penalty rather than a query. The route-choice SCREEN already warns that a
  // posted return after 31 October counts as late — but that warning dies with the tab,
  // and the failure it guards against is precisely someone downloading in December and
  // posting in January. Until now the artefact in their hand said nothing.
  POST_BY_DEADLINE_ITEM,
  "Check every figure against your own records. You are responsible for what you send.",
  // TR2 now carries the subbie's OWN answers, so this line asks them to check their answers
  // rather than ours. The PR #213 wording ("we have answered 'No' to every question except
  // Self-employment — check that is right for you") became false the moment the questions were
  // asked, and false in the direction that matters: it invited them to check our guess on the
  // page that decides which supplementary pages HMRC expects. On-screen copy is gone when they
  // close the tab and HMRC's own guidance sheet is dropped from the PDF, so this has to travel
  // with the paper.
  "On page TR 2 we have filled in the answers you gave us. Check each one still reads the way you meant it.",
  "Sign the declaration at box 22 on page TR 8.",
  "Write the date you post it next to your signature.",
  "Check your name, address, UTR, National Insurance number and date of birth are right.",
  "Keep a copy for your records before you post it.",
];

/**
 * The cover-sheet steps for the HANDWRITTEN route, where we print the arithmetic and the subbie
 * writes in everything only they can supply.
 *
 * This list IS Aaron's condition for the route existing at all — 5 Aug 2026: "if you intend them
 * to be hand-written, the cover page needs to say so explicitly." A pack of half-blank official
 * forms with no instruction sheet is worse than no pack: the subbie has no way to know which
 * blanks are theirs to fill and which mean we got something wrong. On-screen copy is gone the
 * moment the tab closes and HMRC's own guidance sheet is dropped from the PDF, so this is the
 * only instruction that travels with the paper.
 *
 * The TR 2 item carries a STOP condition rather than an instruction, and that is the one line
 * here doing safety work. On the printed route the API refuses to build a return we cannot
 * support; on this route the subbie fills TR 2 in themselves, so nothing server-side can catch
 * a Yes. Aaron, 6 Aug 2026: "We need to ask the client and anything other than a no at this
 * stage we cannot proceed." Without this line they would post a return whose supplementary
 * pages are missing, which HMRC queries months later.
 */
export const HANDWRITTEN_POST_CHECKLIST: readonly string[] = [
  // Same first line as POST_CHECKLIST, and it matters MORE here: this route asks the
  // subbie to hand-write a page of details before posting, so the gap between download
  // and post is longer by construction.
  POST_BY_DEADLINE_ITEM,
  // The "fill in the blanks we have left you" line that used to sit HERE, as item 2 of 11,
  // is now HANDWRITTEN_BLANKS_NOTICE and is drawn as a callout above this list. It was moved
  // rather than duplicated — see that constant for why burying it here was the actual defect.
  "Page TR 1: your full name, UTR, National Insurance number, date of birth and address. Add your name and UTR to the page headers.",
  // Box 1 is the only PRINTED value on this list, so it asks them to check rather than write. It
  // falls back to the generic "Subcontractor" wherever the trade was never captured, and a wrong
  // trade description on a signed return is worth catching.
  "Page SES 1: box 1: check the business description fits your trade; box 2: the postcode of your business address (your home postcode if you work from home).",
  "Page SES 1: boxes 5Q and 6Q: mark No if you did not start or cease in the year; otherwise mark Yes and enter the start date in box 5 or final trading date in box 6. Box 7: write 05 04 2026, or your final trading date if you ceased.",
  "Page TR 6, boxes 4 to 7: bank name, account holder, sort code and account number. Leave blank and HMRC send a cheque instead.",
  "Page TR 2: question 2 is already answered Yes. Put an X in 'No' against the other eight questions.",
  "BEFORE YOU POST: if any TR 2 question other than question 2 is truthfully Yes for you (a PAYE job, partnership, property, foreign income, a trust, capital gains, or living abroad), stop and contact us. Your return needs pages this pack does not include.",
  "Check every figure against your own records. You are responsible for what you send.",
  "Sign the declaration at box 22 on page TR 8 and write the date you post it beside your signature.",
  "Keep a copy before you post it.",
];

/**
 * The heading and body of the callout that opens the HANDWRITTEN cover sheet, telling the
 * subbie that the empty boxes are deliberate before they ever turn to the form.
 *
 * WHY THIS IS A CALLOUT AND NOT A BULLET. It used to be item 2 of the eleven in
 * HANDWRITTEN_POST_CHECKLIST, below a three-line penalty warning, and that placement failed
 * against the only reader who has ever been observed using the pack. Aaron — who KNEW the pack
 * was hand-fill, and had this very cover sheet in front of him — screenshotted the blank Issue
 * address block on TR 1 on 7 Aug 2026 as though it were a defect. If the instruction did not
 * reach an accountant who was looking for problems, it will not reach a subcontractor who is
 * not: he either concludes the form is broken and does nothing, or never notices the box and
 * posts a return with no address on it. Neither failure is visible to us, because the pack is
 * behaving exactly as specified.
 *
 * The wording therefore states that the blanks are EXPECTED, which nothing on the sheet
 * previously did — the old bullet said what to do, never that an empty box was normal, and
 * "blank means broken" was the reading that actually occurred.
 *
 * MOVED, NOT ADDED. The cover sheet must stay one page (sa103s-pdf.test.ts pins the pack at
 * 11 pages and the checklist to a fixed vertical budget), so lifting a line out of the list to
 * pay for the callout keeps the height roughly flat. Do not restore it to the checklist and
 * keep this too; two copies of the same instruction is how the page grows to twelve.
 *
 * NOTHING IS PRINTED ON THE HMRC FORM ITSELF. That was the other option put to Aaron on
 * 10 Aug 2026 — mark the blank boxes on the form so an empty box visibly says "you write this
 * here" — and he declined it, 11 Aug 2026: "Cover sheet is fine for Andrew". The overlay is
 * deliberately untouched; a mark of ours on a posted return is his call, and the answer was no.
 */
export const HANDWRITTEN_BLANKS_HEADING = "SOME BOXES ARE BLANK ON PURPOSE";
export const HANDWRITTEN_BLANKS_NOTICE =
  "In black ink, fill in the blanks we have left you: the details only you can give. " +
  "They are not a mistake: we cannot supply them for you. The list below names every one.";

/**
 * The cover sheet's headline, which differs by route.
 *
 * The handwritten pack used to be headed "Your tax return is ready to print and post", which is
 * the single largest piece of text on the page and, on a pack with a page of empty boxes, says
 * the opposite of what the reader needs to know. It is the first thing seen and it framed the
 * blanks as a fault before the checklist got a chance to frame them as expected.
 */
export function coverSheetTitleFor(identifiers: FilingIdentifierMode): string {
  return identifiers === "handwritten"
    ? "Your tax return: a few boxes are yours to fill in by hand"
    : "Your tax return is ready to print and post";
}

/**
 * The cover-sheet checklist for a given identifier mode. A function rather than a lookup at each
 * call site so a future third mode is a compile error here and nowhere else.
 */
export function postChecklistFor(
  identifiers: FilingIdentifierMode,
): readonly string[] {
  return identifiers === "handwritten"
    ? HANDWRITTEN_POST_CHECKLIST
    : POST_CHECKLIST;
}

/**
 * The cover copy for the UNPAID PREVIEW, kept here beside the other two covers so all cover
 * wording lives in one file.
 *
 * WHY THE PREVIEW NEEDS ITS OWN COVER AT ALL. The preview is built on the `handwritten`
 * identifier route, because that route already leaves the identity boxes empty for free. But
 * the handwritten COVER is an instruction sheet: it names every blank the subbie must fill in
 * by hand and walks them through posting the result. Printing it on a document somebody has
 * not paid for hands them the product and the instructions for using it, which is the one
 * thing an unpaid preview must not do.
 *
 * ⚠️ NOTHING HERE MAY INSTRUCT THE READER TO FILE. No "sign it", no "post it", no deadline,
 * no list of blanks. `drawCoverSheet` branches the handwritten callout, the "Before you post
 * it" checklist and PREPARE_AND_POST_NOTICE out of this variant for exactly that reason.
 *
 * ⚠️ THE NOTICE DELIBERATELY DOES NOT CLAIM THE NAME IS BLANK, and that is a claim about the
 * COPY rather than about the document. `fillPreparedReturnPdf` does print whatever name it is
 * handed on both routes, so a notice saying "your name is blank too" would be false on the
 * paid pack. What the preview route itself hands over is the EMPTY STRING
 * (`app/api/upload/return-preview/route.ts`: `LeadStore` exposes no name reader), so today's
 * preview carries no name at all — which is why the notice names only the three identifiers
 * and says nothing either way about the name.
 */
export const PREVIEW_COVER_TITLE = "Your tax return, ready to unlock";
export const PREVIEW_COVER_NOTICE =
  "This is a preview of the return we have prepared from your documents and your answers. " +
  "Every figure in it is the real one. Your UTR, National Insurance number and date of birth " +
  "are left blank until you unlock it, and the wording across each page comes off then too.";

/**
 * The two filing instructions the PAID cover carries and the preview must not.
 *
 * Exported constants rather than literals inside `drawCoverSheet` so the preview's negative
 * assertions can name them BY REFERENCE. Retyped into a `not.toContain` they would rot in the
 * one direction that matters: reword either sentence and the test goes on passing against a
 * string nothing draws any more, while the real instruction is restored to an unpaid document.
 *
 * `STANDARD_COVER_PREPARED_BY` is the footer's role line (the declaration version is appended
 * after it); `STANDARD_COVER_KEEP_BACK` is the orientation line the preview replaces with
 * `PREVIEW_COVER_NOTICE`, because naming which pages go in the envelope is itself a filing
 * instruction.
 */
export const STANDARD_COVER_PREPARED_BY =
  "Prepared by Quibo for you to check, sign and post yourself.";
export const STANDARD_COVER_KEEP_BACK =
  "This page is from Quibo, not HMRC. Keep it: post only the SA100 and SA103S pages that follow.";
/** The preview's footer role line: where the figures came from, and nothing to do. */
export const PREVIEW_COVER_PREPARED_BY =
  "Prepared by Quibo from your documents and your answers.";

/**
 * SA103S box 7 — "Date your books or accounts are made up to".
 *
 * DERIVED, never asked. Aaron, 5 Aug 2026: "fill it automatically as 05/04/2026. On the cash
 * basis with tax-year reporting it's 5 April for these returns (31 March to 5 April are treated
 * the same), so no need to ask the subcontractor."
 *
 * THE EXCEPTION IS WHY THIS IS A FUNCTION AND NOT A CONSTANT, in his words: "if 6Q is ever
 * answered 'Yes', box 7 should show the final date of trading (the box 6 date) instead of 5
 * April." A business that ceased in November made its accounts up to November, and printing
 * 5 April for it is a wrong date on a signed return that renders perfectly and would pass every
 * other test in this file.
 *
 * `taxYearEnd` is a PARAMETER (the caller passes SA103S_TAX_YEAR_END) rather than read here, so
 * the form year and this date cannot drift apart, and the function stays pure.
 *
 * The `ceaseDate` guard is belt-and-braces: `FilingTradingPeriod` types the date as present iff
 * `ceasedInYear`, and the route enforces it. Falling back to the year end rather than returning
 * `undefined` keeps a malformed input from throwing inside a date comb at draw time.
 */
export function accountingDateFor(
  trading: FilingTradingPeriod,
  taxYearEnd: string,
): string {
  return trading.ceasedInYear && trading.ceaseDate
    ? trading.ceaseDate
    : taxYearEnd;
}

/**
 * Prepare a SA100 + SA103S return from real figures and the taxpayer's details.
 *
 * Box values come entirely from `computeSa103sBoxes` (the SSOT arithmetic: box 9 = turnover,
 * box 20 = total allowable expenses, box 21 = box 9 − box 20, box 38 = CIS), and the box
 * numbers/labels/order from `SA103S_BOX_MAP`. Pure and deterministic.
 */
export function prepareSa103sReturn(input: Sa103sReturnInput): PreparedReturn {
  const boxes = computeSa103sBoxes(input.figures);

  // Map each SSOT box key to its computed value. Keyed by Sa103sBoxKey so a new box in the
  // map without a value here is a compile error rather than a silent gap. A `null` means the
  // box is meant to stay EMPTY (boxes 28/31 when the net profit isn't positive), not zero.
  const valueByKey: Record<Sa103sBoxKey, number | null> = {
    turnover: boxes.box9,
    totalAllowableExpenses: boxes.box20,
    netProfit: boxes.box21,
    // Box 25 — null when there is no vehicle claim, so the box drops out of the return
    // entirely rather than printing a 0 the subbie never asserted.
    capitalAllowances: boxes.box25,
    zeroEmissionCarAllowance: boxes.box24_1,
    otherBusinessIncome: boxes.box10,
    netBusinessProfit: boxes.box28,
    totalTaxableProfits: boxes.box31,
    cisDeducted: boxes.box38,
  };

  // Drop the empty boxes entirely rather than carrying a null through: both renderers then
  // simply never see them, and the PDF filler leaves those comb cells untouched.
  const sa103s: PreparedBox[] = SA103S_BOX_MAP.flatMap((entry) => {
    const value = valueByKey[entry.key];
    return value === null
      ? []
      : [{ box: entry.box, label: entry.label, value }];
  });

  // THE CASH-BASIS INVARIANT, asserted on the derived output rather than trusted from
  // SA103S_BOX_MAP's contents — a value can only reach the form if it reaches this array.
  //
  // Fail-closed and LOUD, because the failure it guards against is silent: adding box 8 or a
  // still-forbidden capital-allowance box to the map would tick "traditional accounting" or
  // populate a box Aaron requires empty, on a return the subbie signs, while every figure
  // still reconciles and every existing test stays green. It also protects the REAL box 28/31
  // formula in `computeSa103sBoxes` (box 28 = box 21 + box 26 + box 27 − boxes 22 to 25.2, box
  // 31 = box 28 + box 30 − box 29), which needs boxes 22–24, 25.1, 25.2, 26, 27, 29 and 30 to
  // stay at zero. Box 25 is the one deliberate exception: a car claimed on actual costs cannot
  // be expensed under the cash basis, so its relief is a capital allowance there instead, and
  // `computeSa103sBoxes` subtracts it as a real term rather than assuming it's empty. See
  // SA103S_CASH_BASIS_EMPTY_BOXES for Aaron's wording and box 8's inverted polarity.
  //
  // A throw is right rather than a filter: silently dropping the box would keep the return
  // internally consistent while discarding a figure someone deliberately configured, so the
  // caller could never tell the difference between "not requested" and "refused".
  const forbidden = sa103s.filter((box) =>
    SA103S_CASH_BASIS_EMPTY_BOXES.includes(box.box),
  );
  if (forbidden.length > 0) {
    throw new Error(
      `SA103S cash-basis invariant violated: box(es) ${forbidden
        .map((b) => b.box)
        .join(", ")} must stay empty on the cash basis`,
    );
  }

  // THE LAYOUT INVARIANT. A box with no signed-off coordinates cannot be drawn, and a return
  // that quietly omits one while box 28 still subtracts it does not reconcile against itself —
  // HMRC would read a net business profit below the box 21 printed on the same page, with
  // nothing on the paper to explain the gap. Refuse loudly instead: same reasoning as the
  // cash-basis throw above, and a filter would be wrong here for the same reason — it would
  // leave the caller unable to tell "no allowance" from "allowance discarded".
  //
  // Boxes with no VALUE never reach `sa103s`, so an unsigned box that nobody filled in is not
  // an error; only a figure we cannot place is.
  const signedOffBoxKeys = new Set(
    input.signedOffBoxes ?? SA103S_LAYOUT_SIGNED_OFF_BOXES,
  );
  const unplaceable = sa103s.filter(
    (box) => !signedOffBoxKeys.has(keyForBox(box.box)),
  );
  if (unplaceable.length > 0) {
    throw new Error(
      `SA103S layout invariant violated: ${unplaceable
        .map((b) => `box ${b.box}`)
        .join(", ")}: no signed-off coordinates to print into`,
    );
  }

  const { personal } = input;
  // What both routes carry. Everything below this is identifier-dependent.
  const common = {
    taxYear: personal.taxYear,
    fullName: personal.fullName,
    businessDescription: personal.businessDescription,
    sa103sEnclosed: true,
  } as const;

  // Spread the identifiers only on the printed route. The handwritten branch adds NO keys at
  // all — not empty strings — so every downstream "absent ⇒ skip" branch leaves those boxes
  // untouched, and no placeholder can reach a form the subbie signs.
  const sa100: PreparedSa100 =
    personal.identifiers === "handwritten"
      ? { ...common, identifiers: "handwritten" }
      : {
          ...common,
          identifiers: "printed",
          utr: personal.utr,
          nino: personal.nino,
          dateOfBirth: personal.dateOfBirth,
          address: personal.address,
          businessPostcode: personal.businessPostcode,
          trading: personal.trading,
          supplementaryPages: personal.supplementaryPages,
          // Box 7 — derived, not collected. A ceased business gets its final date of trading
          // here rather than 5 April; see accountingDateFor.
          accountingDate: accountingDateFor(
            personal.trading,
            SA103S_TAX_YEAR_END,
          ),
          // Passed through only when supplied — an absent key must stay absent so the PDF
          // filler leaves the repayment boxes blank rather than drawing empty strings.
          ...(personal.bankDetails
            ? { bankDetails: personal.bankDetails }
            : {}),
        };

  return {
    sa100,
    sa103s,
    // SA110 summary. Computed from the same figures (net profit and CIS deducted), at full
    // precision — SA110's boxes carry pence, unlike the whole-pound SA103S combs. Whether it is
    // PRINTED is a separate, gated decision; see the field's comment on PreparedReturn.
    //
    // BOX 31, NOT BOX 21 — see Sa110Input.netProfit's doc. box21 === box28 === box31 held before
    // a car's capital allowance could populate box 25; now box28/31 = box21 − box25, so feeding
    // box21 here would tax the profit the allowance was meant to relieve, in the same envelope
    // as an SA103S box 31 that already carries the subtraction. `SA110_BOXES_SIGNED_OFF` is
    // false today, so nothing reaches a customer with this figure yet — but it must be right
    // the day that gate opens, not fixed the day someone notices it wasn't.
    sa110: computeSa110Figures({
      netProfit: boxes.box31 ?? 0,
      cisDeducted: boxes.box38,
      region: personal.region,
    }),
    notice: PREPARE_AND_POST_NOTICE,
    declarationVersion: DECLARATION_VERSION,
  };
}

/** Escape user-supplied text so it can't break or inject into the generated HTML. */
function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] as string,
  );
}

/**
 * Render a prepared return as a clean, print-ready (A4) HTML document. Self-contained
 * (inline styles, no external assets) so it prints/opens anywhere. Personal details are
 * HTML-escaped. This is a preparation aid for the subbie to check and transcribe/sign — not
 * an official HMRC PDF.
 */
export function renderPreparedReturnHtml(prepared: PreparedReturn): string {
  const { sa100, sa103s, notice, declarationVersion } = prepared;

  // Identifier rows are OMITTED WHOLESALE on the handwritten route rather than rendered with
  // empty values: a "Unique Taxpayer Reference" label above a blank cell reads as though the
  // aid lost the subbie's details, when in fact they are theirs to write onto the form.
  const identityRows =
    sa100.identifiers === "printed"
      ? `
      <dt>Unique Taxpayer Reference (UTR)</dt><dd>${escapeHtml(sa100.utr)}</dd>
      <dt>National Insurance number</dt><dd>${escapeHtml(sa100.nino)}</dd>
      <dt>Address</dt><dd>${[
        sa100.address.line1,
        sa100.address.line2,
        sa100.address.town,
        sa100.address.postcode,
      ]
        .filter((line): line is string => Boolean(line?.trim()))
        .map((line) => escapeHtml(line))
        .join("<br />")}</dd>`
      : `
      <dt>Your details</dt><dd>To be written on the form by hand: see the cover sheet</dd>`;

  const boxRows = sa103s
    .map(
      (b) => `
        <tr>
          <td class="box-num">Box ${escapeHtml(b.box)}</td>
          <td class="box-label">${escapeHtml(b.label)}</td>
          <td class="box-value">${escapeHtml(formatGBP(b.value))}</td>
        </tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Prepared tax return: ${escapeHtml(sa100.fullName)} (${escapeHtml(sa100.taxYear)})</title>
    <style>
      @page { size: A4; margin: 20mm; }
      body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #1a1a1a; line-height: 1.5; }
      h1 { font-size: 20px; margin: 0 0 4px; }
      h2 { font-size: 15px; margin: 24px 0 8px; border-bottom: 1px solid #ccc; padding-bottom: 4px; }
      .muted { color: #555; font-size: 13px; }
      .notice { background: #f5f2ea; border: 1px solid #e0d9c8; border-radius: 8px; padding: 12px 14px; font-size: 13px; margin: 16px 0; }
      dl { display: grid; grid-template-columns: 200px 1fr; gap: 4px 12px; margin: 0; font-size: 14px; }
      dt { color: #555; }
      dd { margin: 0; font-weight: 600; }
      table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 14px; }
      th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid #eee; vertical-align: top; }
      th { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: #555; }
      .box-num { white-space: nowrap; font-weight: 700; }
      .box-value { text-align: right; white-space: nowrap; font-weight: 700; font-variant-numeric: tabular-nums; }
      footer { margin-top: 28px; font-size: 12px; color: #777; }
    </style>
  </head>
  <body>
    <h1>Prepared tax return</h1>
    <p class="muted">SA100 with SA103S (Self-employment, short), tax year ${escapeHtml(sa100.taxYear)}</p>

    <div class="notice">${escapeHtml(notice)}</div>

    <h2>Your details (SA100)</h2>
    <dl>
      <dt>Name</dt><dd>${escapeHtml(sa100.fullName)}</dd>${identityRows}
      <dt>Tax year</dt><dd>${escapeHtml(sa100.taxYear)}</dd>
      <dt>Supplementary pages</dt><dd>SA103S (Self-employment, short) enclosed</dd>
    </dl>

    <h2>Self-employment, short (SA103S)</h2>
    <table>
      <thead>
        <tr><th>Box</th><th>What goes here</th><th>Figure</th></tr>
      </thead>
      <tbody>${boxRows}
      </tbody>
    </table>

    <footer>
      Prepared by Quibo for you to check, sign and post yourself. Quibo does not file on
      your behalf. Declaration wording version ${escapeHtml(declarationVersion)}.
    </footer>
  </body>
</html>`;
}
