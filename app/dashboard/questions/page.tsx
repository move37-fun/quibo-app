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
import { LiveQuestionsFlow } from "@/components/dashboard/QuestionRunner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { getCurrentProfile } from "@/lib/admin/session";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { buildQuestions } from "@/lib/live-questions/questions";
import { getLiveQuestionStore } from "@/lib/live-questions/store";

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

  // Categorisation is still UNWIRED (.claude/rules/document-intake.md) — no
  // pipeline anywhere produces a real Proposal[] for a lead yet, so an
  // honest proposals list is always empty today, not just for this case.
  // With no proposals, buildQuestions's per-merchant loop has nothing to
  // iterate and its motor_method/missing_vehicle_costs branches (both gated
  // on `hasMotorSpend`, which has no proposal to find motor in) never fire —
  // the ONLY question this page
  // can surface right now is the unconditional use_of_home_hours one. That is
  // correct today and becomes richer the moment the categorise step is wired
  // in, not a placeholder invented for this page.
  const questions = buildQuestions([], answers, lock);

  if (questions.length === 0) {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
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
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
      <LiveQuestionsFlow
        leadId={selectedCase.leadId}
        initialQuestions={questions}
      />
    </main>
  );
}
