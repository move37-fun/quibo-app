/**
 * Prepare the printed return for a case whose figure the customer authorised.
 *
 * THE JOIN between the two halves of the self-serve journey. Until this page
 * existed, the only caller of /api/prepared-return was the calculator, which
 * derives its figures from the browser-side estimate — so box 20 on a printed
 * return was whatever the subbie typed into the expenses field, never what
 * categorisation, the live questions and recompute produced from their actual
 * bank statements. The document pipeline earned nothing on the return.
 *
 * Session and case resolution mirror app/dashboard/page.tsx and
 * app/dashboard/questions/page.tsx exactly — same flags, same `?case=` re-check
 * against this session's OWN lookup, same redirect back to the overview when it
 * doesn't match. The route re-runs that check itself; this page is the courtesy
 * copy, not the guard.
 */

import { notFound, redirect } from "next/navigation";
import { PreparedReturnFlow } from "@/components/dashboard/PreparedReturnFlow";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { requireCustomerSession } from "@/lib/auth/customer-session";
import { recordStationVisit } from "@/lib/events/station-visit";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";

export const dynamic = "force-dynamic";

/**
 * SA103S box 1. The calculator supplies the subbie's trade; a dashboard case has
 * no trade attached, so this is the accurate generic for a CIS subcontractor.
 * The form leaves it editable, so nobody is stuck with it.
 */
const DEFAULT_BUSINESS_DESCRIPTION = "Construction subcontractor";

export default async function PreparedReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string }>;
}) {
  if (!CUSTOMER_DASHBOARD_ENABLED) notFound();
  // The paper-post flag gates the whole prepared-return surface, so this page
  // must not resolve while the route it posts to would 404.
  if (!PAPER_POST_FLOW_ENABLED) notFound();
  // Matches the sibling pages: an authorised figure can only have come from the
  // questions flow, which is itself dark while the taxonomy is unsigned.
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) notFound();

  // Session AND assurance level — see app/dashboard/page.tsx for why this sits
  // after the flag checks rather than before them.
  const profile = await requireCustomerSession();

  // VERIFIED session email ONLY, never a request param — findAdoptableCases has
  // no session of its own and trusts this call site to have verified it.
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];
  const { case: selectedId } = await searchParams;
  const selectedCase = selectedId
    ? cases.find((c) => c.leadId === selectedId)
    : undefined;

  // No case, or one this session didn't actually match: back to the overview,
  // which owns picking one.
  if (!selectedCase) redirect("/dashboard");

  // Records that the step was opened, which no artefact can show. No guard: the
  // redirect above already sent away a session with no matched case.
  await recordStationVisit(selectedCase.leadId, "form");

  const authorized = await getAuthorizationStore().latestForLead(
    selectedCase.leadId,
  );

  // REFUSE rather than fall back to an estimate. A case with no authorisation
  // has no evidence-backed figure, and preparing one from anything else is the
  // exact substitution this page exists to remove.
  if (!authorized) {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
        <Card>
          <CardHeader>
            <CardTitle>Authorise your figure first</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>
              We prepare your return from the figure you&apos;ve checked and
              authorised, and we don&apos;t have one for this claim yet.
            </p>
            <p>
              Answer the outstanding questions on your claim, then authorise the
              total. You&apos;ll be able to prepare your return straight after.
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 p-6">
      <PreparedReturnFlow
        leadId={selectedCase.leadId}
        // Display only — the route re-reads these from the same snapshot.
        figures={{
          turnover: authorized.box9,
          totalAllowableExpenses: authorized.box20,
          cisDeducted: authorized.box38,
          // Snapshotted alongside the other boxes at authorisation time — see
          // authorization-store.ts's AuthorizedFigures.box25. Null means no
          // car (or a nil allowance nobody asserted), and `Sa103sFigures`
          // requires a real number rather than defaulting one, so that is the
          // one place `?? 0` belongs: a genuine nil, not a stand-in for "not
          // wired yet".
          capitalAllowances: authorized.box25 ?? 0,
          zeroEmissionCarAllowance: authorized.box24_1 ?? 0,
          otherBusinessIncome: authorized.box10,
        }}
        taxYear={authorized.taxYear}
        region={authorized.taxRegion}
        businessDescription={DEFAULT_BUSINESS_DESCRIPTION}
      />
    </main>
  );
}
