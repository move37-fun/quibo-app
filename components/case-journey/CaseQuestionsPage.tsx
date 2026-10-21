import { redirect } from "next/navigation";
import { SupportDialog } from "@/components/contact/SupportDialog";
import { BlockedDocumentsNotice } from "@/components/dashboard/BlockedDocumentsNotice";
import { ExpenseFormPage } from "@/components/dashboard/ExpenseFormPage";
import { ManualVanCorrectionNotice } from "@/components/dashboard/ManualVanCorrectionNotice";
import { MissingMerchantsNotice } from "@/components/dashboard/MissingMerchantsNotice";
import { LiveQuestionsFlow } from "@/components/dashboard/QuestionRunner";
import { QuestionSection } from "@/components/dashboard/QuestionSection";
import {
  ConfirmAnswersButton,
  FormValidationField,
  QuestionsFormNavigation,
} from "@/components/dashboard/QuestionsFormNavigation";
import { StatementOpenerProvider } from "@/components/dashboard/StatementOpener";
import { JourneyStepHeader } from "@/components/journey/JourneyStepHeader";
import { JourneyVideoTrigger } from "@/components/journey/JourneyVideo";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CisFiguresSummary } from "@/components/upload/CisFiguresSummary";
import { CisTaxReview } from "@/components/upload/CisTaxReview";
import { NextStepsPanel } from "@/components/upload/NextStepsPanel";
import { QuestionsReviewGate } from "@/components/upload/QuestionsReviewGate";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisReviewDraft } from "@/lib/cis-documents/review";
import { buildLedger } from "@/lib/dispositions/ledger";
import { getDispositionStore } from "@/lib/dispositions/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import { manualVanEligible } from "@/lib/expense-form/manual-costs";
import { reviewProgress } from "@/lib/expense-form/review-progress";
import { deriveReviewSurface } from "@/lib/expense-form/review-surface";
import {
  type CaseJourneyContext,
  prepareCaseArtefacts,
} from "@/lib/journey/case-context";
import { caseStationHref } from "@/lib/journey/case-navigation";
import { loadJourneyHeader } from "@/lib/journey/header";
import type { JourneyKnowledge } from "@/lib/journey/stations";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
import { getLeadStore } from "@/lib/leads/store";
import { applyAnswers } from "@/lib/live-questions/apply";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { methodsFromAnswers } from "@/lib/live-questions/method-lock";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { vanSetupState } from "@/lib/live-questions/van-setup";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { vanPurchaseClaimPence } from "@/lib/recompute/expenses";
import { redirectPaidCase } from "@/lib/upload/paid-case";

const PAGE_SHELL =
  "mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-4 p-6";

/**
 * One retry card for any read this page cannot proceed without — the categorise
 * proposals, or the answer scopes. Mirrors the signed-in page's own notice and
 * says the same true thing: something failed on our side, and nothing already
 * answered has been lost.
 */
export function QuestionsLoadFailureNotice() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>We can&apos;t load your questions right now</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        <p>
          Something went wrong on our side. Please refresh in a minute: nothing
          you&apos;ve already answered has been lost.
        </p>
      </CardContent>
    </Card>
  );
}

/** The complete Questions pipeline for both ownership-checked entry routes. */
export async function CaseQuestionsPage({
  context,
  revisionSelector,
}: {
  context: CaseJourneyContext;
  revisionSelector?: string;
}) {
  const { leadId, ownership } = context;
  const stepped = ownership.kind === "session" || TOKEN_JOURNEY_STEPPED;
  await redirectPaidCase(leadId, caseStationHref(ownership, "form"));
  // A saved authorisation freezes the figure before payment has necessarily completed.
  if (await getAuthorizationStore().latestForLead(leadId)) {
    if (ownership.kind === "token" && !stepped) {
      // The flag-off token cannot complete an unpaid close. Preserve the
      // account handoff instead of sending a frozen case to a disabled route.
      return (
        <main className={PAGE_SHELL}>
          <NextStepsPanel
            token={ownership.token}
            accountsEnabled={CUSTOMER_DASHBOARD_ENABLED}
          />
        </main>
      );
    }
    redirect(caseStationHref(ownership, "form"));
  }
  if (!(await prepareCaseArtefacts(context))) {
    return (
      <main className={PAGE_SHELL}>
        <QuestionsLoadFailureNotice />
      </main>
    );
  }

  // Ownership and adoption are established above. Start independent reads
  // while the AI gate checks its batches, then render only if that gate passes.
  // `leadId` is guaranteed non-null here, so the header may load unconditionally.
  const headerPromise = loadJourneyHeader(leadId);
  // ⚠️ REFUSED, NEVER DEFAULTED. A subbie can be claiming four years back and
  // the year is never shown on screen, so guessing would stamp the wrong year
  // onto every answer and onto the vehicle method-choice submission — the sole
  // record of which year a mileage-vs-actuals choice was locked for. The same
  // refusal `POST /api/dashboard/answers` makes, so the page cannot offer a
  // question the route would then reject.
  const taxYearPromise = (async (): Promise<string | null> => {
    try {
      return context.figureSubject.kind === "profile"
        ? context.figureSubject.taxYear
        : await getLeadStore().taxYearFor(leadId);
    } catch (error) {
      console.error(
        "[questions] tax year lookup threw",
        error instanceof Error ? error.message : "unknown error",
      );
      return null;
    }
  })();
  let store: ReturnType<typeof getLiveQuestionStore> | null = null;
  let dispositionStore: ReturnType<typeof getDispositionStore> | null = null;
  try {
    store = getLiveQuestionStore();
    dispositionStore = getDispositionStore();
  } catch (error) {
    console.error(
      "[questions] store construction threw",
      error instanceof Error ? error.message : "unknown error",
    );
  }
  // Case answers stay lead-scoped; the verified context selects vehicle/method ownership.
  const answersPromise = Promise.all([
    store?.listAnswers(leadId).catch(() => null) ?? Promise.resolve(null),
    store?.listMethodLocks(context.artefactOwner).catch(() => null) ??
      Promise.resolve(null),
    store?.listVehicles(context.artefactOwner).catch(() => null) ??
      Promise.resolve(null),
    store?.listAnswerScopes(leadId).catch(() => null) ?? Promise.resolve(null),
    // The per-line decisions. Per CASE like the answers, so this screen and
    // the signed-in one see exactly the same set.
    dispositionStore?.listDispositions(leadId).catch(() => null) ??
      Promise.resolve(null),
  ]);
  const proposalsPromise = loadCaseProposals(leadId, {
    allowIncompleteForQuestions: true,
  }).catch(() => ({ kind: "unavailable" as const }));

  // The rail's own read, independent of everything below: a failed answers/
  // proposals read must not also blank out where the subbie stands.
  const artifacts = await loadCaseArtefacts(leadId);

  // Re-read on every request, including direct URLs and refreshes. Old answers
  // and a first proposal never bypass unfinished processing of later uploads.
  if (artifacts?.aiReviewComplete !== true) {
    redirect(
      stepped
        ? caseStationHref(
            ownership,
            artifacts?.statementBatchCount === 0 ? "documents" : "ai_review",
          )
        : `/upload/${encodeURIComponent(ownership.kind === "token" ? ownership.token : "")}`,
    );
  }

  // Records that the step was opened, which no artefact can show. BELOW the
  // redirect check (FIX 2, 15 Sep 2026), not before it as this used to be:
  // `redirect()` throws, so recording first would still have written a
  // `questions` visit for a request the guard immediately bounced away,
  // inflating the drop-off metric this call exists to produce in the
  // direction that looks like success.
  if (leadId) await recordStationVisit(leadId, "questions");

  const [header, taxYear, answerReads, loaded] = await Promise.all([
    headerPromise,
    taxYearPromise,
    answersPromise,
    proposalsPromise,
  ]);
  const [answers, locks, knownVehicles, answerScopes, dispositions] =
    answerReads;

  // `leadId` is guaranteed non-null here (the notFound() above already
  // refused a missing one), so knowledge is always `known` or `unreadable`,
  // never `no_lead`.
  const knowledge: JourneyKnowledge = artifacts
    ? { kind: "known", artifacts }
    : { kind: "unreadable" };
  // The page participates, so standing on the questions step lights that
  // station even before the first answer is saved. `furthestPosition` takes the
  // later of the two, so the rail never walks backwards.
  const stationsFor = (formReady: boolean) =>
    artifacts
      ? journeyStationsFrom(
          knowledge,
          furthestPosition("questions", positionFromArtifacts(artifacts)),
          {
            formReachable: PAPER_POST_FLOW_ENABLED,
            formReady,
            stepped,
            // The page you are ON. The position above stays the furthest the case
            // has reached, so the rail is still monotone; this is what stops it
            // lighting a station you are not standing on.
            //
            // Accounts always use station routes. Private links retain their
            // unstepped presentation while the deployment gate is closed.
            here: stepped ? "questions" : undefined,
            nav: { ...ownership, here: "questions" },
          },
        )
      : null;

  // ⚠️ A FAILED SCOPES READ REFUSES THE PAGE. `null` is "we could not read what
  // these answers were about", which is NOT "they have no scope": treating it
  // as the latter would apply every stored answer as still current and re-ask
  // nothing that a later upload has widened. Same for an unavailable proposals
  // read — telling a subbie "nothing to check" during an outage is a false
  // statement about their own return.
  // ⚠️ A FAILED DISPOSITIONS READ JOINS THEM. `null` is "we could not read what
  // this subbie decided per line", not "they decided nothing": rendering with
  // an empty map would show every ledger correction reverted to the merchant
  // group's own answer, with nothing on screen to say the read had failed.
  const failed =
    answers === null ||
    locks === null ||
    knownVehicles === null ||
    answerScopes === null ||
    dispositions === null ||
    loaded.kind === "unavailable";
  const cisDraft = failed ? null : await getCisReviewDraft(leadId);
  // The CIS review card owns these answers while its evidence is being checked.
  const cisReviewOwnsFigures =
    cisDraft?.status === "waiting" || cisDraft?.status === "ready";

  const proposals = loaded.kind === "ready" ? loaded.proposals : [];
  const surface =
    failed || !taxYear
      ? null
      : deriveReviewSurface({
          proposals,
          answers,
          // Non-null on this branch — `failed` covers the null case above.
          answerScopes: answerScopes as ReadonlyMap<string, string | null>,
          locks: locks as NonNullable<typeof locks>,
          knownVehicles: knownVehicles as NonNullable<typeof knownVehicles>,
          // Non-null on this branch — `failed` covers the null case above.
          dispositions: dispositions as NonNullable<typeof dispositions>,
          taxYear,
        });
  const visibleRunnerQuestions =
    surface?.remainingRunnerQuestions.filter(
      (question) =>
        !cisReviewOwnsFigures ||
        (question.kind !== "turnover_declared" &&
          question.kind !== "cis_materials_declared"),
    ) ?? [];
  const vanDetails = surface?.scopedAnswers.find(
    (answer) => answer.kind === "van_details" && answer.onFinance,
  );
  const financeProvider =
    vanDetails?.kind === "van_details" ? vanDetails.financeProvider : null;
  const vanSetup = surface
    ? vanSetupState(
        surface.scopedAnswers,
        knownVehicles as NonNullable<typeof knownVehicles>,
      )
    : null;
  const staleManualVanCost =
    Boolean(
      surface?.expenseForm.manualCosts.some((item) => item.group === "van"),
    ) &&
    !manualVanEligible(
      knownVehicles as NonNullable<typeof knownVehicles>,
      methodsFromAnswers(surface?.scopedAnswers ?? []),
    );

  // A single saved answer moves the artefact position to Form, while this
  // surface may still have categories or return figures left to confirm.
  const formReady =
    (loaded.kind === "ready" || loaded.kind === "none") &&
    surface !== null &&
    !reviewProgress(
      surface.expenseForm,
      surface.questions,
      visibleRunnerQuestions,
      surface.remainingRunnerQuestions.filter(
        (question) =>
          !visibleRunnerQuestions.some((visible) => visible.id === question.id),
      ),
    ).hasRequiredActions &&
    !staleManualVanCost &&
    (vanSetup?.ready ?? false) &&
    (cisDraft?.status === "not_required" ||
      (cisDraft?.status === "ready" && cisDraft.confirmed));
  const formHref =
    stepped && PAPER_POST_FLOW_ENABLED
      ? caseStationHref(ownership, "form", revisionSelector)
      : undefined;
  // Form remains actionable here so an unfinished customer gets validation
  // feedback rather than an inert rail. The server still guards the route.
  const stations =
    stationsFor(formReady)?.map((station) =>
      station.station === "form" && formHref
        ? { ...station, nav: { kind: "href" as const, href: formHref } }
        : station,
    ) ?? null;

  // Derive the ledger from the same scoped answers and owner as the API.
  const applied = surface
    ? applyAnswers(
        proposals,
        surface.scopedAnswers,
        locks as NonNullable<typeof locks>,
        knownVehicles as NonNullable<typeof knownVehicles>,
        dispositions as NonNullable<typeof dispositions>,
      )
    : null;
  const ledgerRows = applied
    ? buildLedger(
        proposals.map((p) => p.group),
        new Map(proposals.map((p) => [p.group.merchantKey, p])),
        dispositions as NonNullable<typeof dispositions>,
        // Same pair as the session door — the two question doors must not
        // disagree about what a payment says it claims.
        applied,
      )
    : [];
  return (
    <QuestionsReviewGate
      ownership={ownership}
      reviewHref={caseStationHref(ownership, "ai_review", undefined, stepped)}
    >
      <QuestionsFormNavigation formHref={formHref}>
        <main className="relative min-h-dvh overflow-x-clip">
          <div
            aria-hidden
            className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
          />
          <Navbar />

          <section className={PAGE_SHELL}>
            <JourneyStepHeader
              header={header}
              stations={stations}
              step="Questions"
              actions={
                <>
                  <JourneyVideoTrigger />
                  <SupportDialog
                    entryPoint="step-header"
                    ownership={ownership}
                  />
                </>
              }
              title="Check what we found"
              description="Nothing is lost if you stop. Come back to your case any time."
              detail={
                loaded.kind === "ready" ? (
                  <p>
                    From the {loaded.fileCount} statements you sent on{" "}
                    {new Date(loaded.uploadedAt).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}
                    .
                  </p>
                ) : null
              }
            />

            {failed ? (
              <QuestionsLoadFailureNotice />
            ) : !taxYear || !surface ? (
              // No tax year on the lead — see the refusal above. Nothing here is
              // answerable, so the page says so rather than asking questions whose
              // answers the route would refuse to store.
              <QuestionsLoadFailureNotice />
            ) : (
              <>
                {/* The ready figures are editable in the open review card below;
                    keep the separate summary only for waiting/error notices. */}
                {cisDraft && cisDraft.status !== "ready" ? (
                  <CisFiguresSummary draft={cisDraft} />
                ) : null}
                <FormValidationField id="cis-review-validation">
                  <QuestionSection title="Check your CIS figures" defaultOpen>
                    <CisTaxReview ownership={ownership} />
                  </QuestionSection>
                </FormValidationField>
                <MissingMerchantsNotice
                  missingMerchantKeys={
                    loaded.kind === "ready" ? loaded.missingMerchantKeys : []
                  }
                />
                {/* Task 5 of the 2026-09-15 "partial categorisation" plan: the
                other half of Task 2's decision to categorise a usable family
                alone. Sends the subbie back to the token's own bank-statement
                door, which accepts both families. */}
                <BlockedDocumentsNotice
                  blockedFamilies={
                    loaded.kind === "ready" ? loaded.blockedFamilies : []
                  }
                  reviewHref={`${caseStationHref(ownership, "documents", undefined, stepped)}#bank-statements`}
                />

                {/*
              ⛔ THIS PASSED `batchId={null}` UNTIL 22 SEP 2026, AND THE
              REVERSAL IS DELIBERATE. The reasoning for the null was that
              /api/dashboard/documents/file-url was SESSION-gated, this page
              has no session, and handing a whole bank statement to anyone
              holding a forwarded link is a materially bigger disclosure than
              the merchant names and totals the cards already show.

              The first half stopped being true: the route now takes the same
              `CaseOwnership` proof as the rest of this journey. The second
              half is answered by what the same link already opens, which is
              a charge, a saved card, the SA100 identity details and the
              finished return. A link that can file a return but not show the
              statement it was built from asks the subbie to check our
              transcription against a document we will not let them see. The
              full argument, and everything that did NOT loosen with it, lives
              on the route.
            */}
                <StatementOpenerProvider
                  ownership={ownership}
                  batchId={loaded.kind === "ready" ? loaded.batchId : null}
                  fileNames={loaded.kind === "ready" ? loaded.fileNames : []}
                  sourceBatches={
                    loaded.kind === "ready" ? loaded.sourceBatches : []
                  }
                  fileFamilies={
                    loaded.kind === "ready" ? loaded.fileFamilies : []
                  }
                >
                  <section
                    id="expense-review"
                    className="mt-6"
                    aria-label="Review your work costs"
                  >
                    <ExpenseFormPage
                      ownership={ownership}
                      form={surface.expenseForm}
                      proposals={proposals}
                      applied={applied ?? undefined}
                      ledgerRows={ledgerRows}
                      presentation="review"
                      vanSetup={vanSetup ? { ...vanSetup, taxYear } : undefined}
                      vanQuestions={surface.vanRunnerQuestions}
                      nextStepHref={
                        formReady &&
                        !staleManualVanCost &&
                        stepped &&
                        PAPER_POST_FLOW_ENABLED
                          ? caseStationHref(ownership, "form", revisionSelector)
                          : undefined
                      }
                      manualVanEligible={manualVanEligible(
                        knownVehicles as NonNullable<typeof knownVehicles>,
                        methodsFromAnswers(surface.scopedAnswers),
                      )}
                      requiredQuestions={surface.questions}
                      remainingQuestions={visibleRunnerQuestions}
                      externallyHandledQuestions={surface.remainingRunnerQuestions.filter(
                        (question) =>
                          !visibleRunnerQuestions.some(
                            (visible) => visible.id === question.id,
                          ),
                      )}
                      continuationBlockedReason={
                        staleManualVanCost
                          ? "Correct the added van costs above before continuing."
                          : loaded.kind !== "ready" && loaded.kind !== "none"
                            ? "We are still reading your statements."
                            : cisDraft?.status === "waiting"
                              ? "Your CIS figures are still being checked above."
                              : cisDraft?.status === "ready" &&
                                  !cisDraft.confirmed
                                ? "Check and confirm your CIS figures above."
                                : !cisDraft
                                  ? "We couldn't check your CIS figures. Refresh the page to try again."
                                  : undefined
                      }
                      vanPurchasePence={vanPurchaseClaimPence(
                        surface.scopedAnswers,
                        taxYear,
                      )}
                      financeProvider={financeProvider}
                    />
                  </section>

                  {staleManualVanCost ? <ManualVanCorrectionNotice /> : null}
                  {visibleRunnerQuestions.length > 0 ? (
                    <section
                      className="mt-8 space-y-3"
                      aria-label="Other questions about your return"
                    >
                      <QuestionSection title="A few more things about your return">
                        <FormValidationField id="return-questions">
                          <LiveQuestionsFlow
                            ownership={ownership}
                            initialQuestions={visibleRunnerQuestions}
                          />
                        </FormValidationField>
                      </QuestionSection>
                    </section>
                  ) : null}
                </StatementOpenerProvider>

                {stepped && PAPER_POST_FLOW_ENABLED ? (
                  <div className="mx-auto mt-10 w-full sm:w-72">
                    <ConfirmAnswersButton />
                  </div>
                ) : ownership.kind === "token" &&
                  formReady &&
                  !staleManualVanCost ? (
                  <NextStepsPanel
                    token={ownership.token}
                    accountsEnabled={CUSTOMER_DASHBOARD_ENABLED}
                  />
                ) : null}
              </>
            )}
          </section>

          {ownership.kind === "token" ? <Footer ownership={ownership} /> : null}
        </main>
      </QuestionsFormNavigation>
    </QuestionsReviewGate>
  );
}
