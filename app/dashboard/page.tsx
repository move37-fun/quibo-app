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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { displayNameFor } from "@/lib/admin/display-name";
import { getCurrentProfile } from "@/lib/admin/session";
import { findAdoptableCases } from "@/lib/live-questions/adopt";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string }>;
}) {
  if (!CUSTOMER_DASHBOARD_ENABLED) notFound();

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

  // Categorisation is still UNWIRED (.claude/rules/document-intake.md) — no
  // pipeline anywhere produces a real Proposal[] for a lead yet, so today an
  // honest proposalCount is always 0 for every case, not just this one. This
  // renders CaseOverview's "still reading your statements" state, which is
  // correct now and becomes real once that pipeline lands — it is not a
  // placeholder value invented for this page.
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
      <CaseOverview
        leadId={selectedCase.leadId}
        proposalCount={0}
        outstanding={[]}
      />
    </main>
  );
}
