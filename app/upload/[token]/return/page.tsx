/**
 * Final stepped token Form. New purchases require a ready server-calculated
 * figure; existing purchases render from their frozen authorization even after
 * later document changes. The shared close offers £99 payment and download,
 * with no preview or filing questionnaire. Token, paper-post and taxonomy gates
 * are checked before ownership or case data is read.
 */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { JourneyStepHeader } from "@/components/journey/JourneyStepHeader";
import { JOURNEY_PAGE_SHELL } from "@/components/journey/shell";
import { paidRevisionBody } from "@/components/return-revisions/PaidRevisionBody";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Card } from "@/components/ui/card";
import { ReturnCloseBody } from "@/components/upload/ReturnCloseBody";
import { isBillingEligible, QUIBO_FEE_AMOUNT } from "@/config/billing";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { RETURN_REVISIONS_ENABLED } from "@/config/return-revisions";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import { resolveCohortForLead } from "@/lib/billing/cohort";
import { returnEntitlement } from "@/lib/billing/return-entitlement";
import { getPaymentStore } from "@/lib/billing/store";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import { formCalculationExplanation } from "@/lib/filing/form-calculation-explanation";
import {
  authorizedCalculationRows,
  authorizedRefundPence,
} from "@/lib/filing/paid-return";
import { loadJourneyHeader } from "@/lib/journey/header";
import type { JourneyKnowledge } from "@/lib/journey/stations";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
import { redirectTargetForStep } from "@/lib/journey/step-guard";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { loadCaseFigure } from "@/lib/recompute/load-case-figure";
import { resolveRevisionOwnership } from "@/lib/return-revisions/ownership";

// Per-token live state (validity, figure, mandate) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your return | Quibo",
  description: "Check the return we've prepared and tell us you're happy.",
  // The URL IS the credential. No public/shared link should be indexed.
  robots: { index: false, follow: false },
};

/**
 * The shell every branch below renders inside. Aliased rather than used inline
 * because this file references it in several branches; the reasoning for the
 * measure lives on the constant itself.
 */
const PAGE_SHELL = JOURNEY_PAGE_SHELL;

/**
 * One panel for anything we could not read on our side.
 *
 * ⚠️ IT NEVER SAYS THE FIGURES ARE WRONG, because they are not: our read
 * failed, their case did not. And it offers the one thing that can actually
 * help, which is coming back, rather than instructing something this screen
 * gives no way to do.
 */
function LoadFailureNotice() {
  return (
    <Card className="rounded-3xl p-8 text-center">
      <h2 className="text-xl font-bold">We can&apos;t show your return yet</h2>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
        Something went wrong on our side. Nothing you&apos;ve answered has been
        lost. Please come back to your link in a few minutes and we&apos;ll try
        again.
      </p>
    </Card>
  );
}

export default async function ReturnStepPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams?: Promise<{ revision?: string }>;
}) {
  // ⛔ FLAGS FIRST, BEFORE ANY OTHER WORK. This route is reachable directly and
  // not only through the redirector, so it must 404 exactly as its sibling
  // stations do while any of its three gates is closed. The route exists in the
  // tree either way; only the flags decide whether it answers.
  if (!PAPER_POST_FLOW_ENABLED || !EXPENSE_TAXONOMY_SIGNED_OFF) {
    notFound();
  }

  const { token } = await params;
  const revisionSelector = (await searchParams)?.revision;
  const documents = getCisDocumentStore();
  const resolved = await documents.resolveToken(token);

  // A guessed/bogus token should look like a page that doesn't exist.
  if (resolved.status === "not_found") notFound();

  // `findLeadForUnexpiredToken` deliberately ignores `identity_claimed`: a subbie
  // reaching the close has almost always already spent the CIS half.
  const leadId =
    resolved.status === "expired"
      ? null
      : await documents.findLeadForUnexpiredToken(token);

  // Turning off the new-purchase journey must never strand an existing paid token.
  if (
    !TOKEN_JOURNEY_STEPPED &&
    (!leadId || !(await getPaymentStore().successfulPaymentForLead(leadId)))
  )
    notFound();

  const authorization = leadId
    ? await getAuthorizationStore().latestForLead(leadId)
    : null;
  const artifacts = leadId ? await loadCaseArtefacts(leadId) : null;

  // ⛔ NAVIGATION RULE: a request for a station AHEAD of the subbie's actual
  // position redirects to where they really are; one BEHIND it is served.
  // Kept here for symmetry with every other station page, and INERT by
  // construction: `form` is the last station, so nothing can be ahead of it and
  // this can only ever return null today. That is exactly why it is not the
  // protection — see the figure gate below. `redirect()` throws `NEXT_REDIRECT`
  // and must stay outside any try/catch; there is none here.
  if (artifacts && !authorization) {
    const target = redirectTargetForStep(
      "form",
      positionFromArtifacts(artifacts),
      token,
    );
    if (target) redirect(target);
  }

  // ── THE FIGURE GATE ────────────────────────────────────────────────────────
  // ⛔ THE REASON THIS PAGE IS SHAPED THE WAY IT IS. See the module doc.
  // `kind: "lead"` because a token proves the CASE and never the person: the
  // per-person artefacts are lead-scoped here and the tax context comes off the
  // lead row, which is the only source this surface has.
  const load =
    leadId && !authorization
      ? await loadCaseFigure({ kind: "lead", leadId })
      : null;
  if (
    load?.kind === "figure" &&
    // `outstanding` is the route's own 409 condition. `missing_input` is
    // turnover, which the questions step asks unconditionally, so it is
    // answerable at the same destination rather than a dead end.
    (load.figure.kind === "outstanding" || load.figure.kind === "missing_input")
  ) {
    redirect(`/upload/${encodeURIComponent(token)}/questions`);
  }

  // Records that the step was opened, which no artefact can show. BELOW BOTH
  // redirects, never above either: `redirect()` throws, so recording first
  // would still write a `form` visit for a request that was bounced away, and
  // this call exists to produce the drop-off metric that would corrupt — in the
  // direction that looks like success.
  if (leadId) await recordStationVisit(leadId, "form");

  // Null without a lead: nobody to greet. The range this carries is deliberately
  // discarded at the mount below, see the note there.
  const header = leadId ? await loadJourneyHeader(leadId) : null;

  const knowledge: JourneyKnowledge = leadId
    ? artifacts
      ? { kind: "known", artifacts }
      : { kind: "unreadable" }
    : { kind: "no_lead" };
  // THE PAGE PARTICIPATES, exactly as every other station page does.
  // `furthestPosition` takes the later of the two, so the rail never walks
  // backwards for a subbie whose artefacts are already ahead.
  const stations = artifacts
    ? journeyStationsFrom(
        knowledge,
        furthestPosition("form", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          stepped: true,
          // The page you are ON. The position above stays the furthest the case
          // has reached, so the rail is still monotone; this is what stops it
          // lighting a station you are not standing on. A no-op here today:
          // `form` is the last station, so the position already equals it.
          here: "form",
          nav: { kind: "token", token, here: "form" },
        },
      )
    : null;

  // ── The stage, derived server-side ─────────────────────────────────────────
  // Everything the body needs as PLAIN DATA. Resolved only on the `ready`
  // branch, which matters for `resolveCohortForLead`: see its comment below.
  let body: React.ReactNode;

  const revisionOwner =
    RETURN_REVISIONS_ENABLED &&
    leadId &&
    authorization &&
    (await returnEntitlement(leadId)).kind === "ready"
      ? await resolveRevisionOwnership({ kind: "token", token }, "archive")
      : null;
  if (revisionSelector && !revisionOwner) notFound();
  if (revisionOwner) {
    body = await paidRevisionBody(
      revisionOwner,
      `/upload/${encodeURIComponent(token)}/return`,
      `/upload/${encodeURIComponent(token)}/questions`,
      revisionSelector,
    );
  } else if (resolved.status === "expired") {
    body = (
      <Card className="rounded-3xl p-8 text-center">
        <h2 className="text-xl font-bold">This link has expired</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          For your security, upload links last {UPLOAD_TOKEN_TTL_DAYS} days.
        </p>
        {/* A plain anchor, never <Link>: the path is a credential. And a real
            control rather than an instruction, because "ask us for a new one"
            with nothing to press is the defect this journey spent 15 Sep 2026
            removing from five screens. */}
        <p className="text-muted-foreground mx-auto mt-4 max-w-sm text-sm">
          <a href="/contact" className="underline">
            Get in touch
          </a>{" "}
          and we will sort it out.
        </p>
      </Card>
    );
  } else if (leadId && authorization) {
    const cohort = await resolveCohortForLead(leadId);
    const mandate = await getPaymentStore().latestMandateForLead(leadId);
    const pending = await getPaymentStore().pendingPaymentForLead(leadId);
    body = (
      <ReturnCloseBody
        token={token}
        refundPence={authorizedRefundPence(authorization)}
        calculationRows={authorizedCalculationRows(authorization)}
        needsCard={
          !pending &&
          (!mandate ||
            mandate.amountPence !== QUIBO_FEE_AMOUNT ||
            (mandate.status !== "mandate_saved" &&
              mandate.status !== "charge_pending"))
        }
        feePence={QUIBO_FEE_AMOUNT}
        billingAvailable={isBillingEligible(cohort)}
        alreadyAuthorized
        initialPaymentState={(await returnEntitlement(leadId)).kind}
      />
    );
  } else if (!leadId || !load || load.kind === "unreadable") {
    body = <LoadFailureNotice />;
  } else if (load.kind === "awaiting_processing") {
    // A real state the case is in, not an outage: the statements are with us
    // and have not become claims yet. It clears on its own, and the review step
    // is where the progress is actually shown, so that is where this points.
    body = (
      <Card className="rounded-3xl p-8 text-center">
        <h2 className="text-xl font-bold">
          Some documents still need processing
        </h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Your return is not ready yet. Check your document statuses to see
          whether processing is still running or a statement needs attention.
        </p>
        <p className="mt-4 text-sm">
          <a
            href={`/upload/${encodeURIComponent(token)}/documents#ai-review`}
            className="underline"
          >
            Review document statuses
          </a>
        </p>
      </Card>
    );
  } else if (load.figure.kind !== "ready") {
    // `refused` — an unsupported tax year or region, which is a legitimate
    // state for a case to be in and one nothing on the questions step can fix.
    // This branch explains the supported boundary before payment.
    body = (
      <Card className="rounded-3xl p-8 text-center">
        <h2 className="text-xl font-bold">
          We can&apos;t finish this one automatically
        </h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          This case is outside the 2025/26 returns this service can prepare. You
          will not be charged.
        </p>
        <p className="mt-4 text-sm">
          <a
            href="https://www.gov.uk/self-assessment-tax-returns"
            className="underline"
          >
            See HMRC filing guidance
          </a>
        </p>
      </Card>
    );
  } else {
    const figure = load.figure;
    // Has this lead already authorised? Read server-side and passed in: the
    // "done" state otherwise lives only in client memory, so a reload would
    // bring the authorise button back with nothing saying they had already
    // authorised and paid, and pressing it again would take a second fee.
    const alreadyAuthorized =
      (await getAuthorizationStore().latestForLead(leadId)) !== null;

    // ⚠️ `resolveCohortForLead` WRITES the cohort the first time it is called,
    // so this page becomes a SECOND place a lead is first priced (the signed-in
    // questions page was the only one). That is correct — it is the moment they
    // are about to pay, and the price is then fixed rather than drifting with
    // the served-client count — but a reader would otherwise take this for a
    // read. It sits on the `ready` branch deliberately: a subbie whose figure
    // is not finished must not be priced by looking at a page.
    const cohort = await resolveCohortForLead(leadId);
    // ONE read, two answers: whether a mandate is still missing, and what the
    // one we DO hold is worth. Reading the row twice would let the two answers
    // disagree about the same person in the same render.
    const mandate = await getPaymentStore().latestMandateForLead(leadId);
    const pending = await getPaymentStore().pendingPaymentForLead(leadId);
    // New purchases need a £99 mandate. Pending charges finish at their
    // existing price; successful historical purchases remain downloadable.
    const needsCard =
      !pending &&
      isBillingEligible(cohort) &&
      mandate?.status !== "charge_pending" &&
      (!mandate ||
        mandate.amountPence !== QUIBO_FEE_AMOUNT ||
        mandate.status !== "mandate_saved");
    const feePence = QUIBO_FEE_AMOUNT;
    const initialPaymentState = alreadyAuthorized
      ? (await returnEntitlement(leadId)).kind
      : "card_required";

    // ⛔ PLAIN DATA ONLY ACROSS THIS BOUNDARY. A function passed from a Server
    // Component to a Client Component throws the masked React error #441, and a
    // no-op arrow is still a function.

    body = (
      <ReturnCloseBody
        token={token}
        result={figure.result}
        applied={figure.applied}
        // Run inside `caseFigureFrom`, so this screen and the authorise route
        // fire the SAME flags on the same case — which is what makes
        // `acknowledgedFlagCodes` comparable at all.
        flags={figure.flags}
        ledgerRows={load.ledgerRows}
        calculationRows={formCalculationExplanation(
          figure.result,
          figure.region,
          load.taxYear,
          load.scopedAnswers,
          figure.applied,
        )}
        needsCard={needsCard}
        feePence={feePence}
        billingAvailable={isBillingEligible(cohort)}
        initialPaymentState={initialPaymentState}
        alreadyAuthorized={alreadyAuthorized}
      />
    );
  }

  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow — anchored to the very top, behind the navbar. */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      <Navbar />

      <section className={PAGE_SHELL}>
        {/* The same bare title stays true for expired, processing, failed, and
            ready returns; each branch below explains its actual state. */}
        <JourneyStepHeader
          header={header ? { ...header, refundRange: null } : null}
          stations={stations}
          step="Form"
          title="Your return"
          description={
            resolved.status !== "expired"
              ? "Nothing is lost if you stop. Come back to this link any time."
              : undefined
          }
        />
        {/* ⚠️ THE HEADER'S FIGURE IS THE ESTIMATE, AND THE PAGE BELOW STATES THE
            AUTHORISED ONE. They are different numbers by design: the estimate is
            the single-pass figure from one declared month, the body's is the
            recomputed return. Keeping the estimate here would invite a subbie to
            read the smaller of the two as a reduction, so this step passes the
            greeting and the WhatsApp note and DROPS the range. */}
        {body}
      </section>

      <Footer />
    </main>
  );
}
