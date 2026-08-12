/**
 * Live-questions runner — the screen that actually asks the outstanding
 * questions for one case, and hands each answer to LiveQuestionsFlow to
 * persist via POST /api/dashboard/answers.
 *
 * Session/case resolution mirrors app/dashboard/page.tsx exactly (same flag,
 * same `?case=` re-check discipline): a request for a `case` this session's
 * own `findAdoptableCases` lookup didn't return is never trusted, it's just
 * treated as no case selected, which sends the customer back to /dashboard to
 * pick one via AdoptionInterstitial. This page adds no second case-picking UI
 * of its own.
 */

import { notFound, redirect } from "next/navigation";
import { AuthoriseAction } from "@/components/dashboard/AuthoriseAction";
import { MissingMerchantsNotice } from "@/components/dashboard/MissingMerchantsNotice";
import { LiveQuestionsFlow } from "@/components/dashboard/QuestionRunner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { DEFAULT_TAX_REGION } from "@/config/tax-rates";
import { getCurrentProfile } from "@/lib/admin/session";
import { getAuthorisationStore } from "@/lib/authorisations/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { applyAnswers } from "@/lib/live-questions/apply";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { buildQuestions } from "@/lib/live-questions/questions";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { recomputeInputFromAnswers } from "@/lib/recompute/from-answers";
import { recompute } from "@/lib/recompute/recompute";
import { runSecondCheck } from "@/lib/recompute/second-check";

export const dynamic = "force-dynamic";

export default async function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string }>;
}) {
  if (!CUSTOMER_DASHBOARD_ENABLED) notFound();

  // Spec §12: EXPENSE_TAXONOMY_SIGNED_OFF false ⇒ the flow refuses outright.
  // Every question this screen asks is phrased in terms of Aaron's nine
  // categories and every answer it collects mints a Confirmed claim against
  // them, so asking at all while the taxonomy is unsigned would collect
  // regulated assertions we could not stand behind. Mirrored on
  // POST /api/dashboard/answers, which is the surface that actually writes.
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) notFound();

  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  // VERIFIED session email ONLY — never a request param, exactly as
  // app/dashboard/page.tsx does it (see lib/live-questions/adopt.ts's module
  // doc on why this call site discipline is the only thing standing between
  // findAdoptableCases and case enumeration).
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];

  const { case: selectedId } = await searchParams;
  const selectedCase = selectedId
    ? cases.find((c) => c.leadId === selectedId)
    : undefined;

  // No case, or a case this session didn't actually match: send back to the
  // overview, which owns picking one (AdoptionInterstitial / case picker).
  // This page has no second copy of that UI.
  if (!selectedCase) redirect("/dashboard");

  const store = getLiveQuestionStore();
  const [answers, lock] = await Promise.all([
    store.listAnswers(selectedCase.leadId),
    store.getMethodLock(profile.id),
  ]);

  // Categorise is now WIRED: proposals for this case's newest reconciled batch
  // become the per-merchant questions. `unavailable` is deliberately NOT folded
  // into `none`: telling a customer "nothing outstanding" during a read outage is
  // a false statement about their own return, so it renders as a retry instead.
  const loaded = await loadCaseProposals(selectedCase.leadId);
  if (loaded.kind === "unavailable") {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
        <Card>
          <CardHeader>
            <CardTitle>We can&apos;t load your questions right now</CardTitle>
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
  const questions = buildQuestions(proposals, answers, lock);
  // A merchant categorise attempted but couldn't rebuild into a usable
  // Proposal (stale category id, unrecognised outcome — see
  // lib/bank-statements/proposal-status.ts's module doc) is neither proposed
  // nor excluded, so it must not be dropped silently: MissingMerchantsNotice
  // surfaces it regardless of which state below renders, since "nothing
  // outstanding" must never be the only thing this screen says when spend is
  // still unresolved behind the scenes.
  const missingMerchantKeys =
    loaded.kind === "ready" ? loaded.missingMerchantKeys : [];

  if (questions.length === 0) {
    // Everything asked has been answered, so this is where the figure itself
    // belongs — the step that turns answers into a number the customer can see.
    // Recompute REFUSES rather than approximating, so each refusal falls back
    // to the plain card below rather than rendering a figure we don't stand
    // behind.
    const applied = applyAnswers(proposals, answers, lock);
    const built = recomputeInputFromAnswers({
      applied,
      answers,
      taxYear: selectedCase.taxYear ?? "",
      // The region gate is CLOSED (SCOTTISH_RATES_SIGNED_OFF is false), so
      // incomeTaxBandsFor returns rest-of-UK bands for everyone and this value
      // is inert today. Threading `leads.tax_region` through
      // findAdoptableCases is the follow-up if Scotland is ever served.
      region: DEFAULT_TAX_REGION,
    });
    const outcome = built.ok ? recompute(built.input) : null;

    if (outcome?.ok) {
      // Read AFTER recompute succeeds: a case that cannot produce a figure has
      // nothing to have authorised, so there is no reason to query for one.
      // `taxYear` is non-empty here — recomputeInputFromAnswers would have
      // refused otherwise, and recompute refuses a year it holds no rates for.
      const authorisation =
        await getAuthorisationStore().getLatestAuthorisation(
          selectedCase.leadId,
          selectedCase.taxYear ?? "",
        );

      return (
        <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 p-6">
          <MissingMerchantsNotice missingMerchantKeys={missingMerchantKeys} />
          <AuthoriseAction
            leadId={selectedCase.leadId}
            result={outcome.result}
            applied={applied}
            // Already filtered through the CLOSED sign-off gate, so this is
            // empty today — the component never runs the check itself. When the
            // gate opens, a non-empty list BLOCKS authorisation rather than
            // annotating it, in the summary and in the route independently.
            flags={runSecondCheck(outcome.result, applied.confirmed)}
            authorised={authorisation !== null}
          />
        </main>
      );
    }

    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 p-6">
        <MissingMerchantsNotice missingMerchantKeys={missingMerchantKeys} />
        <Card>
          <CardHeader>
            <CardTitle>Nothing outstanding right now</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            <p>
              You&apos;ve answered everything we&apos;ve asked so far.
              We&apos;ll let you know if anything else comes up.
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 p-6">
      <MissingMerchantsNotice missingMerchantKeys={missingMerchantKeys} />
      <LiveQuestionsFlow
        leadId={selectedCase.leadId}
        initialQuestions={questions}
      />
    </main>
  );
}
