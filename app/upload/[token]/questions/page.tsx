/**
 * The review surface, reachable with the upload token alone — no sign-in.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS PAGE EXISTS
 * ---------------------------------------------------------------------------
 * This is the answer to "nothing happened". A subbie captured on the web now
 * lands on `/upload/<token>`, uploads their statements and watches them being
 * read — and then, until this page, the journey simply stopped. The AI's
 * findings sat behind a magic-link email that most people never came back for.
 *
 * ⛔ IT ASKS EVERYTHING. Gabriel, 10 Sep 2026: *"I want everything doable with
 * the token."* — vehicles and the mileage-vs-actuals method included, which is
 * often the largest deduction this product produces. It is the SAME
 * `ExpenseFormPage` and the SAME runner remainder as `/dashboard/questions`,
 * built by the SAME `deriveReviewSurface` call, so the two screens cannot drift
 * about what a subbie is asked.
 *
 * ---------------------------------------------------------------------------
 * ⛔ THE ONE THING THAT DIFFERS: WHO OWNS THE PER-PERSON ARTEFACTS
 * ---------------------------------------------------------------------------
 * A token proves ownership of the LEAD; it never proves the identity of the
 * PERSON. So vehicles and method locks written from here belong to the lead
 * (`{kind:"lead"}` — lib/live-questions/owner.ts) and are promoted onto the
 * profile the first time a magic-link-verified session adopts the case. The
 * alternative — resolving a profile from the lead's (never-verified) email —
 * would put one subbie's vehicles and a PERMANENT method lock on a stranger's
 * profile whenever an address was mistyped at capture, and is rejected.
 *
 * ---------------------------------------------------------------------------
 * WHICH FLAG GATES IT
 * ---------------------------------------------------------------------------
 * ⛔ `EXPENSE_TAXONOMY_SIGNED_OFF` ALONE — never `CUSTOMER_DASHBOARD_ENABLED`.
 * That is the dashboard's go-live flag and this is not the dashboard; riding it
 * would take the campaign's own journey dark whenever the dashboard went dark.
 * The taxonomy flag is the one that actually protects the regulated claim:
 * every question here is phrased in Aaron's nine categories and every answer
 * mints a `Confirmed` against them. `POST /api/dashboard/answers` gates its
 * token branch exactly the same way.
 */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BlockedDocumentsNotice } from "@/components/dashboard/BlockedDocumentsNotice";
import { ExpenseFormPage } from "@/components/dashboard/ExpenseFormPage";
import { ManualVanCorrectionNotice } from "@/components/dashboard/ManualVanCorrectionNotice";
import { MissingMerchantsNotice } from "@/components/dashboard/MissingMerchantsNotice";
import { LiveQuestionsFlow } from "@/components/dashboard/QuestionRunner";
import {
  FormValidationField,
  QuestionsFormNavigation,
} from "@/components/dashboard/QuestionsFormNavigation";
import { StatementOpenerProvider } from "@/components/dashboard/StatementOpener";
import { JourneyStepHeader } from "@/components/journey/JourneyStepHeader";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CisFiguresSummary } from "@/components/upload/CisFiguresSummary";
import { CisTaxReview } from "@/components/upload/CisTaxReview";
import { NextStepsPanel } from "@/components/upload/NextStepsPanel";
import { QuestionsReviewGate } from "@/components/upload/QuestionsReviewGate";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisReviewDraft } from "@/lib/cis-documents/review";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { buildLedger } from "@/lib/dispositions/ledger";
import { getDispositionStore } from "@/lib/dispositions/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import { manualVanEligible } from "@/lib/expense-form/manual-costs";
import { reviewProgress } from "@/lib/expense-form/review-progress";
import { deriveReviewSurface } from "@/lib/expense-form/review-surface";
import { loadJourneyHeader } from "@/lib/journey/header";
import type { JourneyKnowledge } from "@/lib/journey/stations";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
import { getLeadStore } from "@/lib/leads/store";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import { applyAnswers } from "@/lib/live-questions/apply";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { methodsFromAnswers } from "@/lib/live-questions/method-lock";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { vanSetupState } from "@/lib/live-questions/van-setup";
import { vanPurchaseClaimPence } from "@/lib/recompute/expenses";

// Per-token live state — must never be cached, and never prerendered.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Check what we found | Quibo",
  description: "Review the work costs we found in your statements.",
  // The URL IS the credential. No public/shared link should be indexed.
  robots: { index: false, follow: false },
};

/**
 * The same wide body as the other token journey steps, with a flex layout
 * that can center the empty-state card.
 */
const PAGE_SHELL =
  "mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-4 p-6";

/**
 * One retry card for any read this page cannot proceed without — the categorise
 * proposals, or the answer scopes. Mirrors the signed-in page's own notice and
 * says the same true thing: something failed on our side, and nothing already
 * answered has been lost.
 */
function LoadFailureNotice() {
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

export default async function TokenQuestionsPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // See the module doc: the taxonomy gate, and deliberately not the dashboard's.
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) notFound();

  // ⛔ THE LEAD COMES FROM THE TOKEN AND ONLY FROM THE TOKEN. There is no
  // `?case=` here and there must never be one: a case id in the URL would be a
  // caller-chosen claim with nothing between it and this subbie's spending.
  //
  // `findLeadForUnexpiredToken` deliberately ignores `identity_claimed`, so this
  // still answers for a token whose CIS half has been claimed — which is most
  // people by the time they reach this page.
  let leadId: string | null;
  try {
    leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
  } catch (error) {
    console.error(
      "[questions] token lookup threw",
      error instanceof Error ? error.message : "unknown error",
    );
    return (
      <main className={PAGE_SHELL}>
        <LoadFailureNotice />
      </main>
    );
  }
  // Unknown, expired and bogus collapse into one null upstream, and a 404 keeps
  // them indistinguishable here.
  if (!leadId) notFound();

  // The rail's own read, independent of everything below: a failed answers/
  // proposals read must not also blank out where the subbie stands.
  const artifacts = await loadCaseArtefacts(leadId);

  // Re-read on every request, including direct URLs and refreshes. Old answers
  // and a first proposal never bypass unfinished processing of later uploads.
  if (artifacts?.aiReviewComplete !== true) {
    redirect(
      TOKEN_JOURNEY_STEPPED
        ? `/upload/${encodeURIComponent(token)}/${artifacts?.statementBatchCount === 0 ? "documents" : "review"}`
        : `/upload/${encodeURIComponent(token)}`,
    );
  }

  // Records that the step was opened, which no artefact can show. BELOW the
  // redirect check (FIX 2, 15 Sep 2026), not before it as this used to be:
  // `redirect()` throws, so recording first would still have written a
  // `questions` visit for a request the guard immediately bounced away,
  // inflating the drop-off metric this call exists to produce in the
  // direction that looks like success.
  if (leadId) await recordStationVisit(leadId, "questions");

  // Unconditional, unlike the other steps: `leadId` is guaranteed non-null by the
  // notFound() above, so there is no expired-token branch to guard against here.
  const header = await loadJourneyHeader(leadId);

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
            stepped: TOKEN_JOURNEY_STEPPED,
            // The page you are ON. The position above stays the furthest the case
            // has reached, so the rail is still monotone; this is what stops it
            // lighting a station you are not standing on.
            //
            // ⛔ CONDITIONAL ON THE FLAG, UNLIKE /documents, /review AND /return, WHICH
            // PASS IT UNCONDITIONALLY. This page has no `TOKEN_JOURNEY_STEPPED`
            // gate: it rides `EXPENSE_TAXONOMY_SIGNED_OFF` alone (see the module
            // doc), so it renders in the un-stepped production world too, where
            // there is no one-page-per-station journey and the artefacts are the
            // only honest answer to "where am I". `/upload/[token]/bank` is
            // conditional for the same reason, and `/upload/[token]` omits it.
            here: TOKEN_JOURNEY_STEPPED ? "questions" : undefined,
            nav: { kind: "token", token, here: "questions" },
          },
        )
      : null;

  // ⚠️ REFUSED, NEVER DEFAULTED. A subbie can be claiming four years back and
  // the year is never shown on screen, so guessing would stamp the wrong year
  // onto every answer and onto the vehicle method-choice submission — the sole
  // record of which year a mileage-vs-actuals choice was locked for. The same
  // refusal `POST /api/dashboard/answers` makes, so the page cannot offer a
  // question the route would then reject.
  let taxYear: string | null = null;
  try {
    taxYear = await getLeadStore().taxYearFor(leadId);
  } catch (error) {
    console.error(
      "[questions] tax year lookup threw",
      error instanceof Error ? error.message : "unknown error",
    );
  }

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
  // ⛔ THE OWNER IS THE LEAD. See the module doc.
  const [answers, locks, knownVehicles, answerScopes, dispositions] =
    await Promise.all([
      store?.listAnswers(leadId).catch(() => null) ?? Promise.resolve(null),
      store?.listMethodLocks({ kind: "lead", leadId }).catch(() => null) ??
        Promise.resolve(null),
      store?.listVehicles({ kind: "lead", leadId }).catch(() => null) ??
        Promise.resolve(null),
      store?.listAnswerScopes(leadId).catch(() => null) ??
        Promise.resolve(null),
      // The per-line decisions. Per CASE like the answers, so this screen and
      // the signed-in one see exactly the same set.
      dispositionStore?.listDispositions(leadId).catch(() => null) ??
        Promise.resolve(null),
    ]);

  const loaded = await loadCaseProposals(leadId, {
    allowIncompleteForQuestions: true,
  }).catch(() => ({
    kind: "unavailable" as const,
  }));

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
    TOKEN_JOURNEY_STEPPED && PAPER_POST_FLOW_ENABLED
      ? `/upload/${encodeURIComponent(token)}/return`
      : undefined;
  // Form remains actionable here so an unfinished customer gets validation
  // feedback rather than an inert rail. The server still guards the route.
  const stations =
    stationsFor(formReady)?.map((station) =>
      station.station === "form" && formHref
        ? { ...station, nav: { kind: "href" as const, href: formHref } }
        : station,
    ) ?? null;

  const ownership: AnswerOwnership = { kind: "token", token };

  // ── Task 13: the case-wide ledger every card's payment disclosure reads ──
  // ⛔ THE SAME `lineEditableMerchantKeys` COMPUTATION
  // `POST /api/dashboard/dispositions` MAKES, over the SAME five reads with
  // this page's own LEAD-scoped artefact owner (`locks`/`knownVehicles` above
  // are already `{kind:"lead"}`, matching the token branch of that route) —
  // so the ledger can never offer a per-line control the route would then
  // 409, or withhold one it would accept. Reuses `surface.scopedAnswers`
  // rather than re-deriving it, and only runs once `surface` exists: it is
  // non-null here exactly when `!failed && taxYear`, the same guard the
  // `dispositions` cast above already relies on.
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
      ownership={{ kind: "token", token }}
      reviewHref={
        TOKEN_JOURNEY_STEPPED
          ? `/upload/${encodeURIComponent(token)}/review`
          : `/upload/${encodeURIComponent(token)}`
      }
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
              title="Check what we found"
              description="Nothing is lost if you stop. Come back to this link any time."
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
              <LoadFailureNotice />
            ) : !taxYear || !surface ? (
              // No tax year on the lead — see the refusal above. Nothing here is
              // answerable, so the page says so rather than asking questions whose
              // answers the route would refuse to store.
              <LoadFailureNotice />
            ) : (
              <>
                {cisDraft ? <CisFiguresSummary draft={cisDraft} /> : null}
                <FormValidationField id="cis-review-validation">
                  <CisTaxReview token={token} />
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
                  reviewHref={`/upload/${encodeURIComponent(token)}/documents#bank-statements`}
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
                  ownership={{ kind: "token", token }}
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
                        TOKEN_JOURNEY_STEPPED &&
                        PAPER_POST_FLOW_ENABLED
                          ? `/upload/${token}/return`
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
                    <FormValidationField id="return-questions">
                      <section
                        className="mt-8 space-y-3"
                        aria-label="Other questions about your return"
                      >
                        <h2 className="text-xl font-semibold">
                          A few more things about your return
                        </h2>
                        <LiveQuestionsFlow
                          ownership={ownership}
                          initialQuestions={visibleRunnerQuestions}
                        />
                      </section>
                    </FormValidationField>
                  ) : null}
                </StatementOpenerProvider>

                {/*
              THE ENDING. Everything asked has been answered, so this is where
              the token journey hands over — and WHERE IT HANDS OVER TO depends
              on which world we are in.

              ⚠️ THE FIGURE AND THE AUTHORISE CONTROL MOVED HERE, THEY ARE NOT
              MISSING. Until Stage 4 this comment said producing a refund figure
              and authorising it were "none of which this surface builds yet",
              and the panel offered a sign-in because the dashboard was the only
              door to a price. Both now exist on the link itself:
              `/upload/<token>/return` shows the stamped preview, takes a card
              and authorises, with no session anywhere. So in the stepped world
              the ending is a Next to that step, and the sign-in panel would be
              a second door to a journey that no longer needs one.

              ⛔ NOT A SECOND "IS IT FINISHED" CHECK — AND THE TWO GATES COINCIDE
              ON *OUTSTANDING*, NOT ON *READINESS*. This branch stays on
              `surface.questions.length === 0`, which is `buildQuestions` over
              the SCOPED answers — the same derivation the return page's own gate
              runs through `caseFigureFrom`'s `applied.outstanding`, over the
              same lead-scoped artefacts. That is all they share.
              `loadCaseFigure` has outcomes this page never sees, and
              `awaiting_processing` is a REACHABLE one rather than a rarity:
              `loadCaseProposals` reports it while a batch is uncategorised or
              nothing reconciled, this page carries on with `proposals = []`, and
              a subbie who has answered the unconditional questions then takes
              this very branch. They press Next and land on "We're still reading
              your statements", which for a batch whose parses all failed is
              where they stay. So the sentence below NAMES THE STEP and does not
              promise the return — the promise was the defect (16 Sep 2026).

              Gating the button on outstanding-ness is still right: anything
              narrower would offer a Next the destination bounces straight back
              here, and anything wider would withhold one it would have accepted.

              ⛔ BOTH FLAGS, NEVER THE JOURNEY ONE ALONE. `/upload/<token>/return`
              gates on `TOKEN_JOURNEY_STEPPED`, `PAPER_POST_FLOW_ENABLED` and the
              taxonomy; the taxonomy already 404s this page, so the pair below is
              what the destination actually needs. On the journey flag alone,
              closing the default-closed paper-post flag sent a FINISHED subbie
              from their only link to a hard 404, with the sign-in panel
              suppressed as well. The rail had the pairing right all along
              (`formReachable: PAPER_POST_FLOW_ENABLED`), which is exactly how it
              came to be missed here.

              With either flag off, `/upload/<token>/return` does not answer, so
              the panel stays exactly as it was: the sign-in is then genuinely
              the only door onward.
            */}

                {formReady && !staleManualVanCost ? (
                  TOKEN_JOURNEY_STEPPED && PAPER_POST_FLOW_ENABLED ? (
                    <div className="mt-10 text-center">
                      <p className="text-muted-foreground mx-auto max-w-sm text-sm">
                        That&apos;s everything we needed from you. The last step
                        is your Self Assessment return.
                      </p>
                      <Button
                        className="mt-5"
                        render={
                          <a
                            href={`/upload/${encodeURIComponent(token)}/return`}
                          />
                        }
                      >
                        Next: your return
                      </Button>
                    </div>
                  ) : (
                    <NextStepsPanel
                      token={token}
                      accountsEnabled={CUSTOMER_DASHBOARD_ENABLED}
                    />
                  )
                ) : null}
              </>
            )}
          </section>

          <Footer />
        </main>
      </QuestionsFormNavigation>
    </QuestionsReviewGate>
  );
}
