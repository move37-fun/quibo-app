/**
 * Customer dashboard — case overview and entry point.
 *
 * Gated on CUSTOMER_DASHBOARD_ENABLED, NOT ADMIN_DASHBOARD_ENABLED — a
 * customer surface must never ride the staff dashboard's flag (see the
 * "DELIBERATELY SEPARATE" note in config/customer-dashboard.ts). This is the
 * commit that makes that flag real: previously nothing read it for page
 * access, and this page gated on ADMIN_DASHBOARD_ENABLED alone.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AdoptionInterstitial } from "@/components/dashboard/AdoptionInterstitial";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { displayNameFor } from "@/lib/admin/display-name";
import { requireCustomerSession } from "@/lib/auth/customer-session";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { caseStationHref, resumeStation } from "@/lib/journey/case-navigation";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { redirectPaidCase } from "@/lib/upload/paid-case";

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

  // Session AND assurance level: signed out → /login, a verified factor not yet
  // presented → /login/verify, enrolment owed under mandatory MFA →
  // /dashboard/security. Deliberately AFTER the flag checks above, so a dark
  // environment 404s rather than redirecting to a sign-in it does not have.
  const profile = await requireCustomerSession();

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
            {/* The footer button below answers the SECOND paragraph (nobody has
                started a claim yet). This one names a different route, for a
                subbie whose details we already hold under another address, and
                it had nothing to press: the card's own comment records that the
                dead end it fixed was "no link, no form and no mailto", and only
                the calculator half of it was ever built. */}
            <p>
              We couldn&apos;t match this email address to a case. If
              you&apos;ve already given us your details through the calculator
              or spoken to us,{" "}
              <Link href="/contact" className="underline">
                get in touch
              </Link>{" "}
              and we&apos;ll link things up: this is not an error, just nothing
              to show yet.
            </p>
            <p>
              If you haven&apos;t started a claim yet, check what you&apos;re
              owed and we&apos;ll take it from there. Use this same email
              address and it will show up here.
            </p>
          </CardContent>
          {/*
           * The dead end this fixes: signup creates an account but no lead, and
           * findAdoptableCases matches on `leads` — so a genuine self-serve
           * customer landed on a card with no link, no form and no mailto.
           *
           * DELIBERATELY NOT "create a lead at signup". `leads` requires
           * `consent` with a server-determined `consent_method`, and a
           * NOT NULL `tax_year` with no default. A signup carries neither, so
           * minting a row here would forge a consent record nobody gave —
           * exactly what .claude/rules/admin-dashboard.md refuses for the same
           * reason on the admin side. The calculator is the surface that
           * legitimately collects both, so we send them there.
           */}
          <CardFooter>
            <Button render={<Link href="/#trades" />}>
              Check what you&apos;re owed
            </Button>
          </CardFooter>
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

  const ownership = { kind: "session" as const, leadId: selectedCase.leadId };
  await redirectPaidCase(
    selectedCase.leadId,
    caseStationHref(ownership, "form"),
  );
  const artifacts = await loadCaseArtefacts(selectedCase.leadId);
  if (!artifacts)
    return (
      <main className="mx-auto max-w-lg p-6">
        <Card>
          <CardHeader>
            <CardTitle>We can’t load your case right now</CardTitle>
          </CardHeader>
          <CardContent>
            Please refresh in a minute. Your answers are saved.
          </CardContent>
        </Card>
      </main>
    );
  const loaded = await loadCaseProposals(selectedCase.leadId).catch(() => ({
    kind: "unavailable" as const,
  }));
  const position = resumeStation(artifacts, loaded.kind);
  redirect(
    caseStationHref(
      ownership,
      position === "estimate"
        ? "documents"
        : position === "form" && !PAPER_POST_FLOW_ENABLED
          ? "questions"
          : position,
    ),
  );
}
