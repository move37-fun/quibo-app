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
import { notFound } from "next/navigation";
import { AdoptionInterstitial } from "@/components/dashboard/AdoptionInterstitial";
import { CaseDocuments } from "@/components/dashboard/CaseDocuments";
import { CaseOverview } from "@/components/dashboard/CaseOverview";
import { CaseStatementUpload } from "@/components/dashboard/CaseStatementUpload";
import { MissingMerchantsNotice } from "@/components/dashboard/MissingMerchantsNotice";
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
import { loadCaseDocuments } from "@/lib/dashboard/documents";
import { getDispositionStore } from "@/lib/dispositions/store";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { buildQuestions } from "@/lib/live-questions/questions";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";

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
  // `candidateLinesForVerdict`/`groupCandidates` here as well as on the questions
  // page. Deriving the count any
  // other way is exactly what would let this card say "3 questions waiting" while
  // the runner shows a different set, and it is what made the unconditional
  // use-of-home question reachable at all. At First-20 volumes (≤12 statements)
  // the arithmetic is trivial.
  const store = getLiveQuestionStore();
  const [
    loaded,
    answers,
    answerScopes,
    locks,
    knownVehicles,
    authorization,
    documents,
    dispositions,
  ] = await Promise.all([
    // ⚠️ `loaded.blockedFamilies` IS DELIBERATELY UNREAD HERE, AND THAT IS
    // CORRECT TODAY, NOT AN OMISSION. This page never mounts
    // `BlockedDocumentsNotice`: `proposals` below feeds only
    // `outstanding.length` (a question COUNT) and `CaseOverview` renders no
    // Pence figure at all, so there is nothing on this screen a partial batch
    // could misrepresent — the "N questions waiting" card just links on to
    // `/dashboard/questions`, which DOES disclose. ⛔ IF THIS PAGE EVER GROWS A
    // FIGURE derived from `proposals` (a spend total, a draft estimate, an
    // "on your return" line), `BlockedDocumentsNotice` MUST be mounted
    // alongside it in the SAME commit — see the trap on `loadCaseProposals`'s
    // `ready` in .claude/rules/expense-pipeline.md, which this call site is an
    // instance of.
    loadCaseProposals(selectedCase.leadId),
    store.listAnswers(selectedCase.leadId),
    // ⚠️ THE SCOPES, for the SAME reason the answers themselves are read
    // here: this count must match the questions page's, and that page drops
    // any answer a later upload has outgrown before counting (see
    // lib/expense-form/answer-scope.ts). Without this read the overview
    // would say "nothing to answer" while the questions page re-asked a
    // widened group — and this card is the ONLY route into that page.
    store.listAnswerScopes(selectedCase.leadId),
    // Per PERSON, not per case — HMRC's method rule follows the vehicle across
    // tax years. Must match the questions page exactly or the two screens
    // disagree about how many questions are waiting.
    store.listMethodLocks({ kind: "profile", profileId: profile.id }),
    store.listVehicles({ kind: "profile", profileId: profile.id }),
    // The ARTEFACT that says this case has been authorised. Batched into the
    // same round-trip as the four above, so the overview costs no extra
    // latency for knowing where the customer actually is.
    getAuthorizationStore().latestForLead(selectedCase.leadId),
    // What they have already sent us. In the same round-trip as the rest, so the
    // list costs no extra latency, and it never throws — a failed read renders as
    // "we couldn't load these", never as "you have sent us nothing".
    loadCaseDocuments(selectedCase.leadId),
    // ⚠️ THE PER-LINE DECISIONS, for the same reason the scopes are read here:
    // this count must match the questions page's. `buildQuestions` asks
    // `vehicle_attribution` for a group only some of whose LINES are motor
    // spend, so without this read the overview could say "nothing to answer"
    // while the page it links to asks one — and this card is the ONLY route
    // into that page.
    getDispositionStore().listDispositions(selectedCase.leadId),
  ]);

  // A failed scopes read refuses the same way a failed proposals read does:
  // `null` means "we cannot tell what these answers were about", so counting
  // them all as current would offer a figure that may cover spend the customer
  // has never seen. A failed dispositions read joins them: `null` is "we could
  // not read what this customer decided per line", not "they decided nothing",
  // and the count below would then disagree with the page it links to.
  if (
    loaded.kind === "unavailable" ||
    answerScopes === null ||
    dispositions === null
  ) {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
        <Card>
          <CardHeader>
            <CardTitle>We can&apos;t load your case right now</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            <p>
              Something went wrong on our side. Please refresh in a minute:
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
  const outstanding = buildQuestions(
    proposals,
    // Scope-filtered, exactly as the questions page counts them.
    splitByScope(answers, proposals, answerScopes).inScope,
    locks,
    knownVehicles,
    dispositions,
  );

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 p-6">
      <MissingMerchantsNotice missingMerchantKeys={missingMerchantKeys} />
      <CaseOverview
        leadId={selectedCase.leadId}
        proposalCount={proposals.length}
        outstanding={outstanding}
        // From the artefact, never from client state — this is what makes the
        // prepared return survive a reload. See lib/case-status/next-step.ts.
        authorized={authorization !== null}
        // The flag is read HERE, server-side, exactly as the questions page
        // does it; CaseOverview never reads one.
        preparedReturnHref={
          PAPER_POST_FLOW_ENABLED
            ? `/dashboard/return?case=${encodeURIComponent(selectedCase.leadId)}`
            : null
        }
      />
      {/*
        BELOW the overview, not above it: someone mid-questions is here to answer
        them, and someone with nothing to answer reads down to this and finds the
        thing to do next. Always rendered — see CaseStatementUpload on why there
        is no "already uploaded" state to hide it behind.
      */}
      {/*
        ABOVE the upload form, because it answers the question a returning subbie
        actually arrives with — "did my statements get through, and which months
        have I already done?" — and that answer changes whether they upload again.
        Renders nothing when they have sent nothing and no read failed, so it never
        sits above the upload card as an empty box.
      */}
      <CaseDocuments leadId={selectedCase.leadId} documents={documents} />
      <CaseStatementUpload leadId={selectedCase.leadId} />
    </main>
  );
}
