/**
 * THE CLOSE — the last station of the stepped tokenised journey, and the one
 * that takes money.
 *
 * A subbie gets here holding nothing but their upload link. They see the return
 * we prepared for them, stamped as a preview; they save a card if they have not
 * already; and they authorise their figure, which is the moment
 * `return_authorizations` is written and the filing fee is charged.
 *
 * ---------------------------------------------------------------------------
 * ⛔ POSITION IS NOT EVIDENCE THE FIGURE IS FINISHED
 * ---------------------------------------------------------------------------
 * `positionFromArtifacts` returns the station AFTER the furthest one passed,
 * and the questions station passes at `answerCount > 0`. So ONE answered
 * question puts a subbie's position at `form`, and the redirector at
 * `/upload/[token]` will send them straight here — with eleven questions
 * outstanding and a card form in front of them. The station guard below cannot
 * catch that (`form` is the LAST station, so nothing is ever ahead of it), and
 * the rail cannot either.
 *
 * The figure itself is the gate. `caseFigureFrom` returning anything other than
 * `ready` means there is no number to authorise, and this page sends them back
 * to `/questions` rather than rendering a price.
 *
 * ⚠️ AND IT MIRRORS THE ROUTE, NOT THE QUESTIONS SCREEN. There are two
 * plausible "is it finished" checks and they are not the same thing:
 * `surface.questions.length === 0` is what the questions page uses to decide it
 * has nothing left to ask, and `applied.outstanding.length > 0` is what
 * `POST /api/dashboard/authorize` refuses on with a 409. This page uses the
 * second, which is what `caseFigureFrom` reports as `outstanding` — because a
 * screen that refuses in a different place from the route renders a pay button
 * the route then rejects, and by then the subbie has typed their card in.
 *
 * ---------------------------------------------------------------------------
 * WHICH FLAGS GATE IT
 * ---------------------------------------------------------------------------
 * Three, and each for its own reason. `TOKEN_JOURNEY_STEPPED` because this
 * route only exists in the stepped world. `PAPER_POST_FLOW_ENABLED` because the
 * preview it shows is a real SA100/SA103S, and that flag gates every surface
 * that produces one. `EXPENSE_TAXONOMY_SIGNED_OFF` because the figure is built
 * out of Aaron's nine categories.
 *
 * ⚠️ THE PREVIEW ROUTE CHECKS ONLY TWO OF THEM, and the third is the one that
 * matters. `POST /api/upload/return-preview` gates on `PAPER_POST_FLOW_ENABLED`
 * and `EXPENSE_TAXONOMY_SIGNED_OFF` and NOT on `TOKEN_JOURNEY_STEPPED`, so in
 * production — where that flag is absent from `wrangler.jsonc` — this page 404s
 * while the route is live and will serve a stamped preview to anyone holding an
 * upload token who posts to it directly. That is not a leak: the preview carries
 * no identity by construction (see the route's own header) and the token is the
 * same credential the rest of the journey rests on. It is recorded because the
 * page and the route are NOT interchangeable gates, and reasoning from "they
 * check the same flags" would be wrong in the one environment that takes money.
 *
 * ⚠️ IT IS NOW THE ONLY ONE LEFT UNGATED, and deliberately so. The four other
 * routes this page drives — `POST /api/dashboard/authorize`,
 * `POST /api/billing/setup-intent`, `POST /api/prepared-return` and
 * `POST /api/return-declaration` — each gained `TOKEN_JOURNEY_STEPPED` on their
 * TOKEN BRANCH ONLY on 16 Sep 2026, because without it a holder of any
 * PRODUCTION upload link could have completed the whole paid close with no page
 * and no sign-in. The preview stays open on the reasoning above: it carries no
 * identity and takes no money. Do not read this paragraph as licence to leave
 * the next money-bearing token route ungated.
 *
 * ⚠️ THE FOURTH WAS MISSED ON THE FIRST PASS. `return-declaration` writes no
 * money and no document, so it read as out of scope next to the other three,
 * and this very paragraph said "three" while a fourth token route was still
 * live in production. It writes a legal attestation, which is why it belongs in
 * the list: the test of what needs the gate is whether the token branch is
 * reachable in an environment where the page that drives it is dark, not
 * whether it moves money.
 *
 * ⛔ `CUSTOMER_DASHBOARD_ENABLED` IS DELIBERATELY ABSENT. That is the
 * dashboard's own go-live flag, and riding it would take the campaign's own
 * journey dark whenever the dashboard went dark.
 */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { JourneyHeader } from "@/components/journey/JourneyHeader";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { JOURNEY_PAGE_SHELL } from "@/components/journey/shell";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ReturnCloseBody } from "@/components/upload/ReturnCloseBody";
import { isBillingEligible } from "@/config/billing";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import { resolveCohortForLead } from "@/lib/billing/cohort";
import { feeToShowPence } from "@/lib/billing/fee-to-show";
import { returnEntitlement } from "@/lib/billing/return-entitlement";
import { getPaymentStore } from "@/lib/billing/store";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import { formCalculationExplanation } from "@/lib/filing/form-calculation-explanation";
import { loadJourneyHeader } from "@/lib/journey/header";
import type { JourneyKnowledge } from "@/lib/journey/stations";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
import { redirectTargetForStep } from "@/lib/journey/step-guard";
import { getLeadStore } from "@/lib/leads/store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { loadCaseFigure } from "@/lib/recompute/load-case-figure";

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
 * SA103S box 1 on the identity form.
 *
 * The same generic the signed-in dashboard offers (`app/dashboard/return/page.tsx`)
 * and the preview route prints, because a token proves the CASE and nothing about
 * the subbie's trade. The form leaves it editable, so nobody is stuck with it.
 */
const DEFAULT_BUSINESS_DESCRIPTION = "Construction subcontractor";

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
}: {
  params: Promise<{ token: string }>;
}) {
  // ⛔ FLAGS FIRST, BEFORE ANY OTHER WORK. This route is reachable directly and
  // not only through the redirector, so it must 404 exactly as its sibling
  // stations do while any of its three gates is closed. The route exists in the
  // tree either way; only the flags decide whether it answers.
  if (
    !TOKEN_JOURNEY_STEPPED ||
    !PAPER_POST_FLOW_ENABLED ||
    !EXPENSE_TAXONOMY_SIGNED_OFF
  ) {
    notFound();
  }

  const { token } = await params;
  const documents = getCisDocumentStore();
  const resolved = await documents.resolveToken(token);

  // A guessed/bogus token should look like a page that doesn't exist.
  if (resolved.status === "not_found") notFound();

  // `findLeadForUnexpiredToken` deliberately ignores `submitted_at`: a subbie
  // reaching the close has almost always already spent the CIS half.
  const leadId =
    resolved.status === "expired"
      ? null
      : await documents.findLeadForUnexpiredToken(token);

  const artifacts = leadId ? await loadCaseArtefacts(leadId) : null;

  // ⛔ NAVIGATION RULE: a request for a station AHEAD of the subbie's actual
  // position redirects to where they really are; one BEHIND it is served.
  // Kept here for symmetry with every other station page, and INERT by
  // construction: `form` is the last station, so nothing can be ahead of it and
  // this can only ever return null today. That is exactly why it is not the
  // protection — see the figure gate below. `redirect()` throws `NEXT_REDIRECT`
  // and must stay outside any try/catch; there is none here.
  if (artifacts) {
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
  const load = leadId ? await loadCaseFigure({ kind: "lead", leadId }) : null;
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

  if (resolved.status === "expired") {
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
            href={`/upload/${encodeURIComponent(token)}/review`}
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
    // The calculator captured the full name on the lead. Read only that column
    // for this token-proved case; the greeting above uses only the first name,
    // and the stamped preview remains identity-free.
    const initialFullName = await getLeadStore()
      .nameFor(leadId)
      .catch(() => null);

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
    const needsCard = isBillingEligible(cohort) && mandate === null;
    // The STORED amount, never a re-derived price. `feeToShowPence` owns both
    // rules and says why: the stored value is what `chargeFilingFee` bills, and
    // an ineligible cohort shows nothing even holding a mandate.
    const feePence = feeToShowPence(cohort, mandate?.amountPence);
    const initialPaymentState = alreadyAuthorized
      ? (await returnEntitlement(leadId)).kind
      : "card_required";

    // ⛔ PLAIN DATA ONLY ACROSS THIS BOUNDARY. A function passed from a Server
    // Component to a Client Component throws the masked React error #441, and a
    // no-op arrow is still a function.
    const boxes = figure.result.boxes;

    body = (
      <ReturnCloseBody
        token={token}
        initialFullName={initialFullName}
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
        initialPaymentState={initialPaymentState}
        alreadyAuthorized={alreadyAuthorized}
        // ⛔ DERIVED FROM `return_declarations`, NEVER FROM CLIENT STATE. The
        // whole stage of this page has to survive a reload: a subbie who
        // declares, closes the tab and comes back on their link must land where
        // they actually are, not at the start. `loadCaseArtefacts` already
        // counts this table for the rail, so it is one read rather than two.
        //
        // ⚠️ IT IS A COUNT OF ANY DECLARATION FOR THIS LEAD. That is right while
        // every producer is a four-statement confirmation of the CURRENT
        // version about this return — today the dashboard's gate and this page's
        // (`CisUploadForm`'s has no production mounter). A future door that
        // recorded a declaration about something else would have to be
        // distinguished here, or it would let a subbie past this gate without
        // one about their return.
        declarationRecorded={(artifacts?.declarationCount ?? 0) > 0}
        // Display only. `/api/prepared-return` re-reads all three from the
        // `return_authorizations` snapshot server-side on the token branch, so
        // what this posts can never change what is printed.
        figures={{
          turnover: boxes.box9,
          totalAllowableExpenses: boxes.box20,
          cisDeducted: boxes.box38,
          capitalAllowances: boxes.box25 ?? 0,
          zeroEmissionCarAllowance: boxes.box24_1 ?? 0,
          // Display the same disposal income that the preview and authorization carry.
          otherBusinessIncome: boxes.box10 ?? 0,
        }}
        taxYear={load.taxYear}
        // The region the figure was ACTUALLY computed under, carried out of
        // `caseFigureFrom` rather than re-derived — the same rule the preview
        // route states. Supplying it means the form does not re-ask, so a subbie
        // cannot contradict the region their authorised figure was built on.
        region={figure.region}
        businessDescription={DEFAULT_BUSINESS_DESCRIPTION}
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

      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            Secure link
          </Badge>
          {/* ⛔ A BARE NOUN PHRASE, AND THAT IS DELIBERATE. This heading sits
              above five different bodies: an expired link, a failed read, a
              case still being processed, a case we cannot finish, and the
              close itself. Anything that CLAIMED something ("your return is
              ready", "check your figures") would be false in at least three of
              them. Each branch below says what is actually true of it. */}
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Your return
          </h1>
          {resolved.status !== "expired" && (
            <p className="text-muted-foreground mx-auto mt-3 max-w-xl text-sm">
              Nothing is lost if you stop. Come back to this link any time.
            </p>
          )}
        </div>
      </section>

      <section className={PAGE_SHELL}>
        {/* ⚠️ THE HEADER'S FIGURE IS THE ESTIMATE, AND THE PAGE BELOW STATES THE
            AUTHORISED ONE. They are different numbers by design: the estimate is
            the single-pass figure from one declared month, the body's is the
            recomputed return. Keeping the estimate here would invite a subbie to
            read the smaller of the two as a reduction, so this step passes the
            greeting and the WhatsApp note and DROPS the range. */}
        <JourneyHeader
          firstName={header?.firstName ?? null}
          refundRange={null}
          whatsappSent={header?.whatsappSent ?? false}
        />

        {stations && (
          <div className="mb-10">
            <JourneyRail stations={stations} />
          </div>
        )}
        {body}
      </section>

      <Footer />
    </main>
  );
}
