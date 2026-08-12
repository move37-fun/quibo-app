/**
 * Customer dashboard — case overview and entry point.
 *
 * Gated on CUSTOMER_DASHBOARD_ENABLED, NOT ADMIN_DASHBOARD_ENABLED — a
 * customer surface must never ride the staff dashboard's flag (see the
 * "DELIBERATELY SEPARATE" note in config/customer-dashboard.ts). This is the
 * commit that makes that flag real: previously nothing read it for page
 * access, and this page gated on ADMIN_DASHBOARD_ENABLED alone.
 */

import { notFound, redirect } from "next/navigation";
import { AdoptionInterstitial } from "@/components/dashboard/AdoptionInterstitial";
import { CaseOverview } from "@/components/dashboard/CaseOverview";
import { MissingMerchantsNotice } from "@/components/dashboard/MissingMerchantsNotice";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { displayNameFor } from "@/lib/admin/display-name";
import { getCurrentProfile } from "@/lib/admin/session";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { buildQuestions } from "@/lib/live-questions/questions";
import { getLiveQuestionStore } from "@/lib/live-questions/store";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string }>;
}) {
  if (!CUSTOMER_DASHBOARD_ENABLED) notFound();

  // Mirrors app/dashboard/questions/page.tsx's own gate (spec §12): this page
  // can now link straight into that one via CaseOverview's CTA, so the two
  // must agree on when the whole flow is reachable. If the taxonomy is ever
  // re-closed for a re-sign-off, the overview must not offer "Answer them
  // now" into a page that would immediately 404 it.
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) notFound();

  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  // VERIFIED session email ONLY — never a request param. This is the one
  // invariant lib/live-questions/adopt.ts's module doc calls out in caps:
  // findAdoptableCases has no session of its own to check, so it trusts this
  // call site completely to have already verified the address.
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];

  if (cases.length === 0) {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
        <Card>
          <CardHeader>
            <CardTitle>We haven&apos;t found a case for you yet</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>
              Signed in as{" "}
              <span className="font-medium text-foreground">
                {displayNameFor(profile)}
              </span>
              .
            </p>
            <p>
              We couldn&apos;t match this email address to a case. If
              you&apos;ve already given us your details through the calculator
              or spoken to us, get in touch and we&apos;ll link things up — this
              is not an error, just nothing to show yet.
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }

  const { case: selectedId } = await searchParams;
  // Only accept a leadId THIS session's own lookup actually returned. The
  // query param is client-controlled, so re-checking it against `cases`
  // (rather than trusting it directly) is what stops it from becoming a way
  // to view a case never offered to this email.
  const selectedCase = selectedId
    ? cases.find((c) => c.leadId === selectedId)
    : undefined;

  if (!selectedCase) {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
        <AdoptionInterstitial cases={cases} />
      </main>
    );
  }

  // Categorise is now WIRED. proposalCount/outstanding are computed the SAME
  // way as app/dashboard/questions/page.tsx — loadCaseProposals then
  // buildQuestions over the same (proposals, answers, locks, vehicles) inputs — so the
  // overview's "N questions waiting" and the runner it links to can never
  // disagree about how many there are. `unavailable` gets its own retry card
  // rather than a false "still reading your statements": that state means
  // "we haven't categorised anything yet", not "we can't tell you".
  //
  // ⚠️ THE COST OF THAT IS DELIBERATE AND MUST NOT BE "OPTIMISED" BY GIVING THE
  // OVERVIEW ITS OWN COUNT. The three reads below are already batched, and the
  // awaits above them are a genuine dependency chain (email → cases → this case),
  // so the sanctioned remedies — cache or parallelise — are spent. What remains is
  // that `loadCaseProposals` re-reads the parsed_statements jsonb and re-runs
  // `groupMoneyOut` here as well as on the questions page. Deriving the count any
  // other way is exactly what would let this card say "3 questions waiting" while
  // the runner shows a different set, and it is what made the unconditional
  // use-of-home question reachable at all. At First-20 volumes (≤12 statements)
  // the arithmetic is trivial.
  const store = getLiveQuestionStore();
  const [loaded, answers, locks, knownVehicles] = await Promise.all([
    loadCaseProposals(selectedCase.leadId),
    store.listAnswers(selectedCase.leadId),
    // Per PERSON, not per case — HMRC's method rule follows the vehicle across
    // tax years. Must match the questions page exactly or the two screens
    // disagree about how many questions are waiting.
    store.listMethodLocks(profile.id),
    store.listVehicles(profile.id),
  ]);

  if (loaded.kind === "unavailable") {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
        <Card>
          <CardHeader>
            <CardTitle>We can&apos;t load your case right now</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            <p>
              Something went wrong on our side. Please refresh in a minute —
              nothing you&apos;ve already answered has been lost.
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }

  const proposals = loaded.kind === "ready" ? loaded.proposals : [];
  // Neither proposed nor excluded — see MissingMerchantsNotice's doc. Shown
  // above CaseOverview so "all done" is never the only thing this page says
  // while spend sits unresolved behind the scenes.
  const missingMerchantKeys =
    loaded.kind === "ready" ? loaded.missingMerchantKeys : [];
  const outstanding = buildQuestions(proposals, answers, locks, knownVehicles);

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 p-6">
      <MissingMerchantsNotice missingMerchantKeys={missingMerchantKeys} />
      <CaseOverview
        leadId={selectedCase.leadId}
        proposalCount={proposals.length}
        outstanding={outstanding}
      />
    </main>
  );
}
