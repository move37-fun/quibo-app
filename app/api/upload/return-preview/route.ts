/**
 * The WATERMARKED PREVIEW of a subbie's return, behind the upload token.
 *
 * This is the close: the thing they look at before they pay. It shows the REAL figures, off
 * the same `caseFigureFrom` call the authorise route recomputes and commits, so what they are
 * looking at is what they are buying.
 *
 * ⛔ IT CARRIES NO IDENTITY. No UTR, no National Insurance number, no date of birth, and no
 * name either: `personal` is built as the `handwritten` member, whose type does not even carry
 * the three identifiers, and `fillPreviewReturnPdf` strips them a second time whatever it is
 * handed. Two independent guards, because this document goes to somebody who has proved they
 * hold a link and nothing else about who they are.
 *
 * ⛔ IT REFUSES EXACTLY WHERE THE PAID PACK REFUSES. A preview that renders a return
 * `/api/prepared-return` would then refuse is worse than no preview at all: the subbie pays
 * first and discovers it afterwards. So the short-form turnover ceiling, the net-loss guard and
 * the one-form-year guard are all repeated here, in the same directions and for the same
 * reasons.
 *
 * ⛔ NOTHING IS PERSISTED AND NOTHING IS CHARGED. Producing a preview is not authorising a
 * figure; `return_authorizations` is untouched and no card is read. The one thing this route
 * shares with `POST /api/dashboard/authorize` is how the figure is assembled, which is the
 * point: the same function, the same scope filter, the same outstanding rule.
 *
 * ⛔ THE TOKEN IS A CREDENTIAL. It is never logged, never echoed into a body, and never put in
 * a header or a filename.
 */

import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { SA103S_SHORT_FORM_TURNOVER_LIMIT } from "@/config/hmrc-boxes";
import { SA_PDF_TEMPLATE_VERSION } from "@/config/hmrc-pdf-layout";
import { canonicalTaxYear } from "@/config/live-questions";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import type { TaxRegion } from "@/config/tax-rates";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getCisReviewDraft } from "@/lib/cis-documents/review";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getDispositionStore } from "@/lib/dispositions/store";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { calculationReportLines } from "@/lib/filing/calculation-report";
import { loadFilingTemplates } from "@/lib/filing/load-templates";
import { fillPreviewReturnPdf } from "@/lib/filing/preview-return";
import { incompleteReturnReason } from "@/lib/filing/return-readiness";
import {
  type FilingFigures,
  type FilingPersonalDetails,
  prepareSa103sReturn,
} from "@/lib/filing/sa103s-return";
import { getLeadStore } from "@/lib/leads/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { describeAnswer } from "@/lib/live-questions/describe-answer";
import type { ArtefactOwner } from "@/lib/live-questions/owner";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { caseFigureFrom } from "@/lib/recompute/case-figures";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";

/**
 * SA103S box 1 on the preview.
 *
 * The real pack takes this from what the customer types into `PrepareReturnForm`, and there is
 * no form here. The same generic wording the live dashboard offers as its default
 * (`app/dashboard/return/page.tsx`) is used instead, so the preview never describes a subbie's
 * trade as something they did not say. It is not a figure, and the preview's promise is about
 * the figures.
 */
const PREVIEW_BUSINESS_DESCRIPTION = "Construction subcontractor";

export async function POST(request: Request) {
  // ── Flags first: while either is closed the endpoint does not exist ────────────────────
  // PAPER_POST_FLOW_ENABLED gates every surface that produces a real SA100/SA103S, and this
  // produces one with a stamp on it. EXPENSE_TAXONOMY_SIGNED_OFF gates what may be claimed at
  // all, so it protects the figure whichever door the caller came through — the same pair of
  // reasons the authorise route gives. A 404 rather than a 403: a closed flow should not
  // confirm that the route exists.
  if (!PAPER_POST_FLOW_ENABLED || !EXPENSE_TAXONOMY_SIGNED_OFF) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let body: { ownership?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const ownership = parseCaseOwnership(body.ownership);
  if (!ownership) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  let leadId: string | null;
  let context: { taxYear: string | null; taxRegion: TaxRegion | null } | null;
  let owner: ArtefactOwner;
  if (ownership.kind === "token") {
    leadId = await getCisDocumentStore().findLeadForUnexpiredToken(
      ownership.token,
    );
    if (!leadId)
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    context = await getLeadStore().taxContextFor(leadId);
    owner = { kind: "lead", leadId };
  } else {
    if (!CUSTOMER_DASHBOARD_ENABLED) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const gate = await requireCustomerApiSession();
    if (gate.status === "mfa-required") return gate.response;
    const profile = gate.status === "ok" ? gate.profile : null;
    if (!profile?.email) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const cases = await findAdoptableCases(profile.email);
    const selected = cases.find((entry) => entry.leadId === ownership.leadId);
    if (!selected)
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    leadId = selected.leadId;
    context = { taxYear: selected.taxYear, taxRegion: selected.taxRegion };
    owner = { kind: "profile", profileId: profile.id };
  }

  if (!context?.taxYear) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const taxYear = context.taxYear;

  // ── The figure, assembled exactly as the authorise route assembles it ─────────────────
  // Same five reads, same scope filter, same `caseFigureFrom`. Not a second implementation:
  // the preview and the commit must never disagree about what is claimed, or the subbie pays
  // for a document showing a number the authorise route then refuses to stand behind.
  //
  // Locks and vehicles are per PERSON and a token proves the CASE, so the owner is lead-scoped
  // (lib/live-questions/owner.ts) and can never read another case's artefacts.
  const store = getLiveQuestionStore();
  const [
    storedAnswers,
    locks,
    knownVehicles,
    loaded,
    answerScopes,
    dispositions,
  ] = await Promise.all([
    store.listAnswers(leadId),
    store.listMethodLocks(owner),
    store.listVehicles(owner),
    loadCaseProposals(leadId),
    store.listAnswerScopes(leadId),
    // The per-line decisions, so the preview claims exactly what the authorise
    // route will. Per CASE, so lead-scoped like the answers.
    getDispositionStore().listDispositions(leadId),
  ]);

  const cisDraft = await getCisReviewDraft(leadId);
  if (cisDraft.status === "unavailable") {
    return NextResponse.json(
      { error: "cis_review_unavailable" },
      { status: 503 },
    );
  }
  if (cisDraft.status === "waiting") {
    return NextResponse.json(
      { error: "cis_statements_awaiting_review" },
      { status: 409 },
    );
  }
  if (cisDraft.status === "ready" && !cisDraft.confirmed) {
    return NextResponse.json(
      { error: "cis_review_outstanding" },
      { status: 409 },
    );
  }

  // A figure computed with no proposals omits every bank-derived expense, which RAISES taxable
  // profit and LOWERS the refund — and the subbie cannot see that anything is missing. Refusing
  // matches the authorise route rather than previewing an understated return we would then
  // refuse to commit. `none` does NOT refuse: a labour-only subbie with nothing uploaded is
  // entitled to a return with no bank-derived expenses.
  if (loaded.kind === "awaiting_processing" || loaded.kind === "unavailable") {
    return NextResponse.json(
      { error: "statements_awaiting_processing" },
      { status: 409 },
    );
  }
  const proposals = loaded.kind === "ready" ? loaded.proposals : [];

  // A failed scopes read is not "no answer has a scope", it is "we cannot tell whether these
  // answers still cover their groups". 503, not a guess in either direction.
  if (answerScopes === null) {
    return NextResponse.json(
      { error: "answer_scopes_unavailable" },
      { status: 503 },
    );
  }

  // Same refusal for the per-line decisions: `null` is "we could not read what
  // this customer decided per line", not "they decided nothing", and previewing
  // with an empty map would show a document claiming the group-level figure
  // that the authorise route would then refuse to stand behind.
  if (dispositions === null) {
    return NextResponse.json(
      { error: "dispositions_unavailable" },
      { status: 503 },
    );
  }

  const { inScope: scopedAnswers } = splitByScope(
    storedAnswers,
    proposals,
    answerScopes,
  );

  const figure = caseFigureFrom({
    proposals,
    scopedAnswers,
    locks,
    knownVehicles,
    dispositions,
    taxYear,
    region: context.taxRegion,
  });

  // ⛔ NO PREVIEW WHILE ANYTHING IS OUTSTANDING, and the refusal carries NO FIGURE. A
  // provisional total is a silent under-claim: it omits whatever the unanswered question was
  // about and reconciles against everything else on the page. Mirrors `applied.outstanding`,
  // which is the same rule the authorise route refuses on, so a subbie is never shown a
  // preview of a figure that route would then 409.
  if (figure.kind === "outstanding") {
    return NextResponse.json(
      { error: "questions_outstanding" },
      { status: 409 },
    );
  }
  if (figure.kind === "missing_input") {
    return NextResponse.json({ error: figure.missing }, { status: 409 });
  }
  if (figure.kind === "refused") {
    return NextResponse.json({ error: figure.refusal }, { status: 409 });
  }

  const boxes = figure.result.boxes;
  const omitted = incompleteReturnReason(figure.result);
  if (omitted) {
    return NextResponse.json(
      { error: "return_incomplete", reason: omitted },
      { status: 409 },
    );
  }

  // FAIL CLOSED above the short form's own turnover ceiling, exactly as the paid route does.
  // SA103S is the SHORT page and HMRC sized box 9's comb to suit (five whole-pound cells), so
  // above this figure the subbie needs SA103F — and `placeCombChars` would throw on the sixth
  // digit rather than render anything.
  if (boxes.box9 >= SA103S_SHORT_FORM_TURNOVER_LIMIT) {
    return NextResponse.json(
      { error: "turnover_above_short_form_limit" },
      { status: 409 },
    );
  }
  // FAIL CLOSED on a net loss, for the reason the paid route gives: box 21 is derived with no
  // clamp, and a negative figure's "-" would be drawn into a whole-pound comb cell as though it
  // were a digit. A loss belongs in box 22, which this flow does not model.
  if (boxes.box20 > boxes.box9 + (boxes.box10 ?? 0)) {
    return NextResponse.json({ error: "net_loss" }, { status: 409 });
  }
  // FAIL CLOSED on the form year. We hold exactly ONE year of templates and one signed-off box
  // map, so any other year would print this year's layout while the subbie believes they are
  // previewing another. `canonicalTaxYear` is the shared normaliser: the lead's year is stored
  // as "2025/26" and the form constant is "2025-26", and a naive `===` rejects the one year we
  // support.
  if (canonicalTaxYear(taxYear) !== canonicalTaxYear(SA_PDF_TEMPLATE_VERSION)) {
    return NextResponse.json(
      { error: "unsupported_form_year" },
      { status: 409 },
    );
  }

  // ── The document ──────────────────────────────────────────────────────────────────────
  // `handwritten`, which is the identifier mode whose TYPE has no UTR, NI number or date of
  // birth on it. `fullName` is empty on purpose: `LeadStore` exposes no name reader, and an
  // empty string leaves the box blank (`drawTextField` skips falsy lines) rather than printing
  // a placeholder that renders as convincingly as a real name.
  const personal: FilingPersonalDetails = {
    identifiers: "handwritten",
    fullName: "",
    businessDescription: PREVIEW_BUSINESS_DESCRIPTION,
    taxYear,
    // The region the figure was ACTUALLY computed under, carried out of `caseFigureFrom`
    // rather than re-derived: re-applying its null fallback here would be a second copy of
    // the rule, free to drift from the one the figures were built with.
    region: figure.region,
  };

  // The boxes recompute produced, in the units `FilingFigures` wants (whole pounds), so
  // nothing is re-rounded on the way through and no figure is computed here.
  const figures: FilingFigures = {
    turnover: boxes.box9,
    totalAllowableExpenses: boxes.box20,
    cisDeducted: boxes.box38,
    capitalAllowances: boxes.box25 ?? 0,
    zeroEmissionCarAllowance: boxes.box24_1 ?? 0,
    // Box 10 is part of the same figure the customer will authorize and receive.
    otherBusinessIncome: boxes.box10 ?? 0,
  };

  // Typed over ArrayBuffer (not ArrayBufferLike) so the bytes are a well-formed BlobPart:
  // the Blob types reject a buffer that might be shared. Same narrowing the paid route does.
  let pdf: Uint8Array<ArrayBuffer>;
  let stage = "prepare";
  try {
    const prepared = prepareSa103sReturn({ personal, figures });
    stage = "templates";
    const templates = await loadFilingTemplates(request);
    stage = "fill";
    pdf = await fillPreviewReturnPdf(
      prepared,
      templates,
      calculationReportLines(
        prepared,
        scopedAnswers.map(
          (answer) =>
            `${answer.questionId.replace(/[_:]/g, " ")}: ${describeAnswer(answer)}`,
        ),
        {
          taxDuePence: figure.result.taxDuePence,
          overpaidPence: figure.result.overpaidPence,
        },
      ),
    );
  } catch (error) {
    console.error(
      "[return-preview] generation failed",
      stage,
      error instanceof Error ? error.name : "unknown",
    );
    // Never leak internals, and never the token. A generic 500 is enough to retry on.
    return NextResponse.json({ error: "preview_failed" }, { status: 500 });
  }

  // INLINE, not an attachment: this is shown on the page they decide from, not downloaded.
  // The filename carries the tax year and nothing else — never the token.
  return new NextResponse(new Blob([pdf], { type: "application/pdf" }), {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="tax-return-preview-${canonicalTaxYear(taxYear).replace("/", "-")}.pdf"`,
    },
  });
}
