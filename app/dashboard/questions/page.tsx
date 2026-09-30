/**
 * The customer's page of cards — the screen that shows the outstanding
 * questions for one case as Rich's cards, and hands each answer to
 * ExpenseFormPage to persist via POST /api/dashboard/answers.
 *
 * Session/case resolution mirrors app/dashboard/page.tsx exactly (same flag,
 * same `?case=` re-check discipline): a request for a `case` this session's
 * own `findAdoptableCases` lookup didn't return is never trusted, it's just
 * treated as no case selected, which sends the customer back to /dashboard to
 * pick one via AdoptionInterstitial. This page adds no second case-picking UI
 * of its own.
 *
 * ⚠️ Task 14 swapped the old one-question-at-a-time `LiveQuestionsFlow` for
 * `ExpenseFormPage` here, but did NOT remove `QuestionRunner`/`LiveQuestionsFlow`
 * — `ChangeAnswerPanel` below still uses its `SingleQuestion` renderer for
 * back-editing on the all-answered branch, AND `LiveQuestionsFlow` itself is
 * STILL RENDERED, below `ExpenseFormPage`, for the REMAINDER: every outstanding
 * `Question` no `CardField` can answer. `buildExpenseForm`'s cards cover every
 * per-merchant and per-vehicle question the fields library actually builds
 * (confirm_group/group_work_amount, apportionment, vehicle_private_use,
 * vehicle_finance_type, "Anything else?"'s three fields), but a good deal more
 * of `buildQuestions`' output has no `CardField` at all —
 * `turnover_declared`/`cis_materials_declared`/`disposal_proceeds` (asked of
 * everyone) and every OTHER per-vehicle motor question (`motor_method`,
 * `vehicle_attribution`, `vehicle_acquisition`, `vehicle_co2`,
 * `vehicle_new_and_unused`, `vehicle_finance_owner_option`,
 * `missing_vehicle_costs`), `disposal_asset_kind`, `use_of_home_months`.
 * `reachableQuestionIds` below derives "what the form CAN ask" from the cards
 * themselves rather than a list of kinds, so this stays correct — the
 * runner's remainder shrinking automatically — the moment a later task moves
 * one of these onto a card, instead of silently double-asking it forever.
 *
 * ⚠️ `ExpenseFormPage` RENDERS ON BOTH BRANCHES. On the outstanding branch it
 * is the main action; on the ALL-ANSWERED branch it is a correction path below
 * the figure and the authorise control — `correctionForm` there. It used to be
 * absent from that branch entirely, which closed the accepted optional-claims
 * route ("Anything else?": home working, and a work cost no statement shows —
 * spec §10) exactly where a subbie sits looking at their figure, and made a
 * wrong `use_of_home_hours` figure uncorrectable from any surface at all,
 * since `editableAnswers` deliberately no longer offers it. It is withheld
 * once the case is authorised, for the same reason `ChangeAnswerPanel` is:
 * `return_authorizations` snapshots the figures.
 */

import { notFound, redirect } from "next/navigation";
import { AuthorizationFlow } from "@/components/dashboard/AuthorizationFlow";
import { BlockedDocumentsNotice } from "@/components/dashboard/BlockedDocumentsNotice";
import { ChangeAnswerPanel } from "@/components/dashboard/ChangeAnswerPanel";
import { ExpenseFormPage } from "@/components/dashboard/ExpenseFormPage";
import { ManualVanCorrectionNotice } from "@/components/dashboard/ManualVanCorrectionNotice";
import { MissingMerchantsNotice } from "@/components/dashboard/MissingMerchantsNotice";
import { LiveQuestionsFlow } from "@/components/dashboard/QuestionRunner";
import { StatementOpenerProvider } from "@/components/dashboard/StatementOpener";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CisFiguresSummary } from "@/components/upload/CisFiguresSummary";
import { StatementCoverage } from "@/components/upload/StatementCoverage";
import { VanSetup } from "@/components/upload/VanSetup";
import { isBillingEligible } from "@/config/billing";
import { CASE_RESPONSE_TIME } from "@/config/case-status";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { requireCustomerSession } from "@/lib/auth/customer-session";
import { resolveCohortForLead } from "@/lib/billing/cohort";
import { feeToShowPence } from "@/lib/billing/fee-to-show";
import { getPaymentStore } from "@/lib/billing/store";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisReviewDraft } from "@/lib/cis-documents/review";
import { buildLedger } from "@/lib/dispositions/ledger";
import { getDispositionStore } from "@/lib/dispositions/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import { manualVanEligible } from "@/lib/expense-form/manual-costs";
import { deriveReviewSurface } from "@/lib/expense-form/review-surface";
import type {
  JourneyKnowledge,
  JourneyRailModel,
} from "@/lib/journey/stations";
import {
  JOURNEY_STATION_COPY,
  journeyCaption,
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import { applyAnswers } from "@/lib/live-questions/apply";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { editableAnswers } from "@/lib/live-questions/editable-answers";
import { methodsFromAnswers } from "@/lib/live-questions/method-lock";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { vanSetupState } from "@/lib/live-questions/van-setup";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { caseFigureFrom } from "@/lib/recompute/case-figures";
import { vanPurchaseClaimPence } from "@/lib/recompute/expenses";

export const dynamic = "force-dynamic";

/**
 * The page shell, shared by all four branches so they cannot drift in width.
 *
 * ⚠️ WIDER THAN THE `max-w-lg` (512px) IT SHIPPED WITH, and the reason is the
 * payment list rather than taste. An expanded card renders a five-column row —
 * date, description, amount, category, "Statement" — of which the description
 * is the only flexible column, so at 512px it wrapped character by character
 * into an unreadable ribbon. Gabriel, 10 Sep 2026: *"we can't read the
 * transaction's description, it reads as a column."*
 *
 * The review now has a main column and a summary rail, so the whole shell
 * needs `max-w-6xl`. The question text itself remains in its own column.
 */
const PAGE_SHELL =
  "mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-4 p-6";

/**
 * The panel that stands in for the figure while `loadCaseProposals` reports
 * `awaiting_processing` — shown ALONGSIDE the question runner, never instead of
 * it (see the long comment at its call site for why the runner keeps rendering).
 *
 * The title is the same wording the retired `CaseProgress` panel used to show
 * on the pre-account upload link; the body is now the `ai_review` station's own
 * caption from the journey rail (`lib/journey/stations.ts`), which superseded
 * `CASE_STAGE_COPY` on 2026-09-14, so this state still grows no copy of its own.
 *
 * ⚠️ THROUGH `journeyCaption`, NOT off `JOURNEY_STATION_COPY` DIRECTLY. Reading
 * the record here would silently diverge from the rail the moment
 * `CASE_RESPONSE_TIME` is set: the rail would gain Aaron's turnaround sentence
 * and this card would not, on the same screen.
 *
 * The model is built rather than cast, and `artifactPresent: true` is the honest
 * value on this branch: `loadCaseProposals` only ever returns
 * `awaiting_processing` when a batch actually EXISTS (a lead with no upload gets
 * `none`), so the statements really are with us and the caption's claim holds.
 * Only `station` and `artifactPresent` are read; `state` is what it says.
 */
function CheckingNotice() {
  const caption = journeyCaption(
    {
      station: "ai_review",
      label: JOURNEY_STATION_COPY.ai_review.label,
      state: "current",
      artifactPresent: true,
    },
    CASE_RESPONSE_TIME,
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>We're going through your statements</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        <p>{caption}</p>
      </CardContent>
    </Card>
  );
}

/**
 * The retry card, for a read this page cannot proceed without — the categorise
 * proposals, or the answer scopes. One component rather than two copies of the
 * same JSX, since both refusals say the same true thing: something failed on
 * our side, and nothing already answered has been lost.
 *
 * ⚠️ TAKES `stations`, AND RENDERS THE RAIL WHEN THEY EXIST (fix round 1, Task 6).
 * The read that failed here is proposals/answer-scopes — a different data
 * source from the journey artefacts `stations` is built from. `loadCaseArtefacts`
 * has its own, separate unreadable case (handled upstream, before this
 * component is ever reached), so on this branch we typically DO know where the
 * subbie stands even though we could not load their expense questions. `/upload/[token]/questions`
 * already renders the rail unconditionally above its own, identically-derived
 * failure branch (`lib/expense-form/review-surface.ts` is the shared
 * derivation); withholding it here was a drift between two screens documented
 * as running the same logic, and it withheld something true on the one screen
 * where a subbie has just been told something went wrong.
 */
function LoadFailureNotice({
  stations,
}: {
  stations: JourneyRailModel[] | null;
}) {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-6">
      {stations && (
        <div className="mb-6">
          <JourneyRail stations={stations} />
        </div>
      )}
      <Card>
        <CardHeader>
          <CardTitle>We can&apos;t load your questions right now</CardTitle>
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

  // Session AND assurance level — see app/dashboard/page.tsx for why this sits
  // after the flag checks rather than before them.
  const profile = await requireCustomerSession();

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

  // Records that the step was opened, which no artefact can show. No guard: the
  // redirect above already sent away a session with no matched case.
  await recordStationVisit(selectedCase.leadId, "questions");

  // The rail's own read, independent of the answers/proposals reads below: a
  // failed scope or proposals read must not also blank out where the subbie
  // stands. `selectedCase` is guaranteed here (the redirect above already sent
  // away a session with no matched case), so knowledge is always `known` or
  // `unreadable`, never `no_lead`.
  const artifacts = await loadCaseArtefacts(selectedCase.leadId);
  const knowledge: JourneyKnowledge = artifacts
    ? { kind: "known", artifacts }
    : { kind: "unreadable" };
  const stations = artifacts
    ? journeyStationsFrom(knowledge, positionFromArtifacts(artifacts), {
        formReachable: PAPER_POST_FLOW_ENABLED,
        // No `nav` is passed here, so `stepped` never actually reaches
        // `navFor` — the dashboard is session-gated and has no token to build
        // a path from.
        stepped: false,
      })
    : null;

  // The locks and the vehicle roster are per PERSON, not per case: HMRC's method
  // rule follows the vehicle across tax years, so both are keyed on profile.id
  // while the answers are keyed on this lead.
  //
  // ⚠️ RESOLUTION 1. `answerScopes` is fetched here and fed to `splitByScope`
  // below, whose filtered output (`scopedAnswers`) goes to `buildQuestions`,
  // `buildExpenseForm`, `editableAnswers`, `applyAnswers` and
  // `recomputeInputFromAnswers`. The filter sits at this one call site rather
  // than inside `buildExpenseForm` because the page and the authorise route
  // call `buildQuestions` and `applyAnswers` directly — a filter inside the
  // form's builder would reach only the cards and leave the figure to be
  // computed from stale answers, which is the exact defect the scope
  // mechanism (lib/expense-form/scope.ts) exists to close: a second statement
  // upload adding lines to an already-answered merchant group would let a
  // stale "All for work" silently cover spend the customer has never seen.
  // How the three answer-posting components below prove ownership to
  // POST /api/dashboard/answers. Built from the case this session actually
  // matched — never from `?case=` — so it carries the same re-derived id the
  // route will re-derive again for itself.
  const sessionOwnership: AnswerOwnership = {
    kind: "session",
    leadId: selectedCase.leadId,
  };

  const store = getLiveQuestionStore();
  const [answers, locks, knownVehicles, answerScopes, dispositions] =
    await Promise.all([
      store.listAnswers(selectedCase.leadId),
      store.listMethodLocks({ kind: "profile", profileId: profile.id }),
      store.listVehicles({ kind: "profile", profileId: profile.id }),
      store.listAnswerScopes(selectedCase.leadId),
      // The per-line decisions from the ledger. Per CASE, so lead-scoped even
      // here where the artefacts above are profile-scoped: a payment belongs to
      // the case, not to the person who happened to decide it.
      getDispositionStore().listDispositions(selectedCase.leadId),
    ]);

  // ⚠️ A FAILED SCOPES READ REFUSES THE WHOLE PAGE. `null` is "we could not
  // read what these answers were about", which is NOT the same as "they have
  // no scope": treating it as the latter would apply every stored answer as
  // still current and hand the customer a figure that may cover spend they
  // have never seen. The retry card is the same one a failed proposals read
  // shows, for the same reason.
  // ⚠️ AND A FAILED DISPOSITIONS READ REFUSES IT TOO, for the same reason:
  // `null` is "we could not read what this customer decided per line", not
  // "they decided nothing per line". Rendering with an empty map would show
  // every ledger correction silently reverted to the merchant group's own
  // answer, and the figure below it would move with them.
  if (answerScopes === null || dispositions === null)
    return <LoadFailureNotice stations={stations} />;

  // Categorise is now WIRED: proposals from EVERY batch this case has, merged
  // (16 Sep 2026), become the per-merchant questions. It read the newest batch
  // alone before, which asked a subbie about one of their bank accounts and
  // silently dropped the rest. `unavailable` is deliberately NOT folded
  // into `none`: telling a customer "nothing outstanding" during a read outage is
  // a false statement about their own return, so it renders as a retry instead.
  const loaded = await loadCaseProposals(selectedCase.leadId, {
    allowIncompleteForQuestions: true,
  });
  if (loaded.kind === "unavailable")
    return <LoadFailureNotice stations={stations} />;
  const cisDraft = await getCisReviewDraft(selectedCase.leadId);

  // Statements were uploaded but have not become claims yet (unreconciled,
  // incomplete, or not yet categorised — see case-proposals.ts).
  //
  // ⚠️ THIS SUPPRESSES THE AUTHORISATION CONTROL, NOT THE QUESTIONS. An earlier
  // version returned the "checking" card here and rendered nothing else, which
  // was wrong in the state EVERY new Facebook lead occupies: `buildQuestions`
  // asks turnover_declared, cis_materials_declared, disposal_proceeds and
  // vehicle_roster UNCONDITIONALLY (use_of_home_hours left this set on 8 Sep
  // 2026 — see questions.ts — and is reached through "Anything else?" instead)
  // — none of them derive from a proposal — so blocking the runner stranded
  // the subbie on questions they could have answered while their statements
  // sat in the queue. It also
  // put this page in direct contradiction with app/dashboard/page.tsx, which
  // counts those same questions and offers "Answer them now": the overview's
  // count and the runner it links to must never disagree, and keeping the
  // runner is what makes the count TRUE rather than something to hide.
  //
  // What must NOT survive this state is the FIGURE: a recompute here would omit
  // every bank-derived expense and understate the refund without the customer
  // ever seeing anything was missing. So `AuthorizationFlow` is withheld and
  // the same "checking" progress copy the pre-account upload link already uses
  // stands in its place, explaining why. The server-side guard in
  // POST /api/dashboard/authorize refuses this state too — that is the backstop,
  // not the only guard.
  const awaitingProcessing = loaded.kind === "awaiting_processing";

  const proposals = loaded.kind === "ready" ? loaded.proposals : [];
  // The batch a payment's `sourceFileIndex` indexes into, so the subbie can open the
  // statement behind a figure. Null in every state but `ready`: there is then no
  // reconciled batch, so no document to address — and an index into the wrong batch
  // would open a real file of theirs with nothing on screen to reveal the mix-up.
  const sourceBatchId = loaded.kind === "ready" ? loaded.batchId : null;
  // The batch's own file names, so the per-payment control can say WHICH
  // document it opens rather than the bare word "Statement".
  const sourceFileNames = loaded.kind === "ready" ? loaded.fileNames : [];

  const sourceBatches = loaded.kind === "ready" ? loaded.sourceBatches : [];

  const sourceFileFamilies = loaded.kind === "ready" ? loaded.fileFamilies : [];

  // ⚠️ SCOPE FILTER → QUESTIONS → CARDS → RUNNER REMAINDER, all in one shared
  // call. `/upload/[token]/questions` runs the IDENTICAL derivation, differing
  // only in who owns the per-person artefacts, so this lives in
  // lib/expense-form/review-surface.ts rather than being written out twice —
  // see that module's doc for why a second copy would drift invisibly.
  const surface = deriveReviewSurface({
    proposals,
    answers,
    answerScopes,
    locks,
    knownVehicles,
    dispositions,
    taxYear: selectedCase.taxYear ?? "",
  });
  const { scopedAnswers, questions, expenseForm } = surface;
  const canAddVanCost = manualVanEligible(
    knownVehicles,
    methodsFromAnswers(scopedAnswers),
  );
  const vanSetup = vanSetupState(scopedAnswers, knownVehicles);
  const vanPurchasePence = vanPurchaseClaimPence(
    scopedAnswers,
    selectedCase.taxYear ?? "",
  );

  // ── Task 13: the case-wide ledger every card's payment disclosure reads ──
  // ⛔ THE SAME `lineEditableMerchantKeys` COMPUTATION
  // `POST /api/dashboard/dispositions` MAKES, over the SAME five reads
  // (proposals, scopedAnswers, locks, knownVehicles, dispositions) with the
  // SAME profile-scoped artefact owner this branch already uses — so the
  // ledger can never offer a per-line control the route would then 409, or
  // withhold one it would accept. Built once, here, and forwarded unchanged
  // to `ExpenseFormPage` (which forwards it to every `ExpenseCardView`)
  // rather than re-derived per card.
  const applied = applyAnswers(
    proposals,
    scopedAnswers,
    locks,
    knownVehicles,
    dispositions,
  );
  const proposalsByMerchantKey = new Map(
    proposals.map((p) => [p.group.merchantKey, p]),
  );
  const ledgerRows = buildLedger(
    proposals.map((p) => p.group),
    proposalsByMerchantKey,
    dispositions,
    // Both facts together: which groups may be corrected line by line, and the
    // share each group's own answers imply — so a suggested line is shown (and
    // its row controls seeded) with the figure the claim will actually use
    // rather than a bare 100.
    applied,
  );
  // A merchant categorise attempted but couldn't rebuild into a usable
  // Proposal (stale category id, unrecognised outcome — see
  // lib/bank-statements/proposal-status.ts's module doc) is neither proposed
  // nor excluded, so it must not be dropped silently: MissingMerchantsNotice
  // surfaces it regardless of which state below renders, since "nothing
  // outstanding" must never be the only thing this screen says when spend is
  // still unresolved behind the scenes.
  const missingMerchantKeys =
    loaded.kind === "ready" ? loaded.missingMerchantKeys : [];
  // A document family (bank or credit card) whose own chain never joined,
  // so the figures on this screen do not include it. Task 5 of the 2026-09-15
  // "partial categorisation" plan: mounted beside MissingMerchantsNotice
  // wherever it renders, for the same reason — this is the disclosure that
  // stops a partial batch shipping silently understated.
  const blockedFamilies = loaded.kind === "ready" ? loaded.blockedFamilies : [];
  // Where "send them again" sends the subbie — the overview page, which is
  // where CaseStatementUpload (the signed-in re-upload form) is mounted.
  const reviewHref = `/dashboard?case=${encodeURIComponent(selectedCase.leadId)}`;

  // `expenseForm` is destructured from `surface` above, BEFORE the branch,
  // because BOTH branches render it. On the outstanding branch it is the main
  // action; on the all-answered branch it is the correction path below the
  // figure (see `correctionForm` there).

  if (questions.length === 0) {
    // Has this lead already authorised? Read ONCE for the whole all-answered
    // branch, because it gates two different things now: the authorise control
    // (a second press would write a duplicate row and take a second payment) and
    // the change-an-answer panel below.
    //
    // ⚠️ WHY IT GATES EDITING TOO. `return_authorizations` SNAPSHOTS the figures
    // at the moment of authorisation. Changing an answer afterwards cannot alter
    // that snapshot, so it would leave the screen showing a figure the customer
    // never authorised, sitting above a record of one they did — with nothing to
    // say which is which. Changing an authorised return is a support
    // conversation, not a form.
    const alreadyAuthorized =
      (await getAuthorizationStore().latestForLead(selectedCase.leadId)) !==
      null;

    // THE ANSWERS THEY MAY STILL CHANGE — the half item 16 left open. Its Back
    // button lives in the runner's component state, and the runner is exactly
    // what this branch does NOT render, so reaching the end used to mean losing
    // every route back to an earlier figure. Derived here instead, which is also
    // what makes it survive a reload and a different device.
    //
    // A pure call over data already read above: no query, and `editableAnswers`
    // probes `buildQuestions` rather than rebuilding question shapes (see its
    // doc for why that distinction is the whole design).
    const editable = alreadyAuthorized
      ? []
      : editableAnswers({
          proposals,
          answers: scopedAnswers,
          locks,
          knownVehicles,
          dispositions,
        });

    const changePanel =
      editable.length === 0 ? null : (
        <ChangeAnswerPanel ownership={sessionOwnership} editable={editable} />
      );

    // ⚠️ THE FORM RENDERS HERE TOO, and it did not before. This branch used to
    // show the figure, the authorise control and `ChangeAnswerPanel` and
    // nothing else, so the "Anything else?" card — the only route to home
    // working, and to a work cost no statement shows (spec §10) — was absent
    // exactly when a subbie is looking at their figure and thinking "what
    // about X?". Worse, `editableAnswers` deliberately drops
    // `use_of_home_hours` (it re-derives via `buildQuestions`, which no longer
    // asks it), so a wrong hours figure — which DOES reach the return through
    // `computeExpenseComponents` — could not be corrected from ANY surface.
    // `ExpenseFormPage`'s `isAlwaysOpen` implements that protection one level
    // down; this is what lets it apply.
    //
    // ⛔ NEVER ONCE AUTHORISED. `return_authorizations` snapshots the figures,
    // so a later edit would leave the screen showing a figure the customer
    // never authorised above a record of one they did — the same reason
    // `changePanel` is withheld then.
    const correctionForm = alreadyAuthorized ? null : (
      <div id="expense-review">
        {vanSetup.decided ? (
          <VanSetup
            ownership={sessionOwnership}
            van={vanSetup.van}
            decided={vanSetup.decided}
            privateUsePercent={vanSetup.privateUsePercent}
            details={vanSetup.details}
            taxYear={selectedCase.taxYear}
          />
        ) : null}
        <CisFiguresSummary draft={cisDraft} />
        {loaded.kind === "ready" ? (
          <StatementCoverage
            files={loaded.coverageFiles}
            taxYear={selectedCase.taxYear ?? ""}
            ownership={sessionOwnership}
          />
        ) : null}
        <ExpenseFormPage
          ownership={sessionOwnership}
          form={expenseForm}
          proposals={proposals}
          applied={applied}
          ledgerRows={ledgerRows}
          presentation="review"
          manualVanEligible={canAddVanCost}
          runnerQuestionCount={surface.runnerQuestions.length}
          vanPurchasePence={vanPurchasePence}
          financeProvider={
            vanSetup.details?.onFinance
              ? vanSetup.details.financeProvider
              : null
          }
        />
      </div>
    );

    // Everything asked has been answered — but with statements still unprocessed
    // there is no figure we would stand behind, so the authorise control never
    // appears and the "checking" copy takes its place. This is the ONLY branch
    // that state suppresses; the runner above it renders as normal.
    if (awaitingProcessing) {
      return (
        <main className={PAGE_SHELL}>
          {stations && <JourneyRail stations={stations} />}
          <MissingMerchantsNotice missingMerchantKeys={missingMerchantKeys} />
          <BlockedDocumentsNotice
            blockedFamilies={blockedFamilies}
            reviewHref={reviewHref}
          />
          <CheckingNotice />
          {/* Offered even here: the case-level figures were answerable while the
              statements queued, so a typo in one is fixable now rather than after
              a wait the customer cannot see the end of. Same for the form —
              "Anything else?" is answerable with no processed statement at all. */}
          <StatementOpenerProvider
            ownership={{ kind: "session", leadId: selectedCase.leadId }}
            batchId={sourceBatchId}
            fileNames={sourceFileNames}
            sourceBatches={sourceBatches}
            fileFamilies={sourceFileFamilies}
          >
            {changePanel}
            {correctionForm}
          </StatementOpenerProvider>
        </main>
      );
    }

    // Everything asked has been answered, so this is where the figure itself
    // belongs — the step that turns answers into a number the customer can see.
    //
    // ⚠️ ONE SHARED STEP, NOT AN ASSEMBLY WRITTEN OUT HERE. `caseFigureFrom`
    // owns apply → outstanding guard → build → recompute → second check, and
    // `POST /api/dashboard/authorize` — which SNAPSHOTS the result into
    // `return_authorizations` and charges a card against it — calls exactly the
    // same function. A second copy of this pipeline would drift on the parts
    // that decide money while both surfaces carried on rendering perfectly.
    //
    // ⚠️ `scopedAnswers`, NEVER the raw list. This is the figure the customer
    // sees and then authorises, so a stale answer applied here widens the
    // claim into the authorisation snapshot.
    const figure = caseFigureFrom({
      proposals,
      scopedAnswers,
      locks,
      knownVehicles,
      dispositions,
      taxYear: selectedCase.taxYear ?? "",
      // The lead's OWN region, not a default — recompute refuses a region we
      // hold no signed-off bands for, and it can only do that if it is told
      // the truth. The null fallback to rest-of-UK lives inside
      // `caseFigureFrom` so this page and the authorise route resolve an
      // absent region identically.
      region: selectedCase.taxRegion,
    });

    // Every non-`ready` outcome falls through to the plain card at the bottom
    // of this branch, exactly as `built.ok ? … : null` plus `outcome?.ok` did
    // before: recompute REFUSES rather than approximating, and a refusal must
    // never render a figure we don't stand behind. `outstanding` is
    // unreachable from here — `applied.outstanding` is `buildQuestions` over
    // the same four arguments `surface.questions` came from, and this branch
    // only runs when that list is empty — but it maps to the same fallback so
    // the impossible state cannot produce a figure either.
    if (figure.kind === "ready") {
      // Does this customer have to save a card before authorising? Decided here,
      // server-side, and only at the point they are actually about to authorise —
      // which is also where their cohort is first assigned, so their price is
      // fixed the moment they reach this step rather than drifting with the
      // served-client count afterwards. Anyone not billing-eligible (billing
      // switched off, or a cohort we have not priced) gets `false` and sees the
      // no-card screen. Since 19 Aug 2026 the launch cohort IS eligible, at £10, so
      // this is where a first-20 customer is first asked for a card.
      const cohort = await resolveCohortForLead(selectedCase.leadId);
      // ONE read, two answers: `needsCard` asks whether a mandate is still missing,
      // and `savedFeePence` is the fee the mandate we DO hold carries. This used to
      // read the row inline inside the `needsCard` expression and throw the row
      // away; reading it twice instead would let the two answers disagree about the
      // same person in the same render.
      const mandate = await getPaymentStore().latestMandateForLead(
        selectedCase.leadId,
      );
      const needsCard = isBillingEligible(cohort) && mandate === null;

      // What the customer is TOLD they will pay, from the amount stored on the
      // mandate — never re-derived from config. `feeToShowPence` owns both rules and
      // says why: the stored value is what `chargeFilingFee` bills, and an
      // ineligible cohort shows nothing even holding a mandate.
      const savedFeePence = feeToShowPence(cohort, mandate?.amountPence);

      // The "done" state lived only in AuthorizationFlow's client state, so a
      // reload used to bring the authorise button back with no sign the customer
      // had already authorised and been charged — and pressing it again took a
      // second payment. `alreadyAuthorized` is read once at the top of this
      // branch and passed in: the component never queries anything.

      return (
        <main className={PAGE_SHELL}>
          {stations && <JourneyRail stations={stations} />}
          <MissingMerchantsNotice missingMerchantKeys={missingMerchantKeys} />
          <BlockedDocumentsNotice
            blockedFamilies={blockedFamilies}
            reviewHref={reviewHref}
          />
          {/* Wraps the summary so each confirmed payment can link to its source
              document — the same capability the question flow below gets. */}
          <StatementOpenerProvider
            ownership={{ kind: "session", leadId: selectedCase.leadId }}
            batchId={sourceBatchId}
            fileNames={sourceFileNames}
            sourceBatches={sourceBatches}
            fileFamilies={sourceFileFamilies}
          >
            <AuthorizationFlow
              // The session proof, spelled out. `AuthorizationFlow` now serves
              // the tokenised close as well, so which credential it is acting
              // on is named at the mount point rather than implied by a bare
              // lead id. Behaviour here is unchanged: the route reads this
              // exactly as it read the legacy `{ leadId }` body.
              ownership={{ kind: "session", leadId: selectedCase.leadId }}
              result={figure.result}
              applied={figure.applied}
              // Run inside `caseFigureFrom`, not in the component, which never
              // runs the check itself — and not here either, so the screen and
              // the authorise route fire the SAME flags on the same case, which
              // is what makes `acknowledgedFlagCodes` comparable at all.
              // SECOND_CHECK_SIGNED_OFF OPENED on 19 Aug 2026, so this is
              // live rather than always-empty: a case whose claims trip Aaron's
              // thresholds gets the "please double-check these" screen in place of
              // the authorise button, and answering it is what lets the charge fire.
              flags={figure.flags}
              ledgerRows={ledgerRows}
              reviewHref={`/dashboard/questions?case=${encodeURIComponent(selectedCase.leadId)}#expense-review`}
              needsCard={needsCard}
              // Resolved HERE, server-side, exactly like `needsCard` — the component
              // never works out who is chargeable or what they pay.
              savedFeePence={savedFeePence}
              alreadyAuthorized={alreadyAuthorized}
              // The onward step, offered only once the paper-post flow is live —
              // the flag is read HERE, server-side, because the component never
              // reads one. Null keeps the post-authorise screen exactly as it was.
              preparedReturnHref={
                PAPER_POST_FLOW_ENABLED
                  ? `/dashboard/return?case=${encodeURIComponent(selectedCase.leadId)}`
                  : null
              }
            />
            {/* BELOW the figure, and below the authorise control. Both are
                correction paths, not the main action — and both are absent
                entirely once authorised, since the snapshot cannot be re-cut.
                The panel first (it names the exact answers to revisit), then
                the cards, which also carry "Anything else?". */}
            {changePanel}
            {correctionForm}
          </StatementOpenerProvider>
        </main>
      );
    }

    // A fifth CaseFigureOutcome member must be a compile error here, not a
    // silent fall-through onto the plain card. The `if` above is kept
    // deliberately (a switch with three empty arms reads as an omission, and
    // this fallback is the fail-closed direction), so nothing else would notice
    // a new outcome arriving.
    const _exhaustive: "outstanding" | "missing_input" | "refused" =
      figure.kind;

    return (
      <main className={PAGE_SHELL}>
        {stations && <JourneyRail stations={stations} />}
        <MissingMerchantsNotice missingMerchantKeys={missingMerchantKeys} />
        <BlockedDocumentsNotice
          blockedFamilies={blockedFamilies}
          reviewHref={reviewHref}
        />
        {figure.kind === "refused" &&
        figure.refusal === "manual_van_cost_needs_correction" ? (
          <ManualVanCorrectionNotice />
        ) : (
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
        )}
        {/* The branch that most needs both: this is where `recompute` REFUSED
            rather than approximating, and one of its refusals — a missing
            turnover — is an answer the customer can fix from right here. */}
        <StatementOpenerProvider
          ownership={{ kind: "session", leadId: selectedCase.leadId }}
          batchId={sourceBatchId}
          fileNames={sourceFileNames}
          sourceBatches={sourceBatches}
          fileFamilies={sourceFileFamilies}
        >
          {changePanel}
          {correctionForm}
        </StatementOpenerProvider>
      </main>
    );
  }

  // THE REMAINDER — every outstanding old-style Question no card field on
  // this form can answer (see the module doc above for the full list). Asked
  // through the OLD runner, on the SAME page, below the cards, rather than
  // stranding the customer: every brand-new lead has turnover_declared etc.
  // outstanding, and any lead with a vehicle has at least motor_method.
  const { runnerQuestions } = surface;

  return (
    <main className={PAGE_SHELL}>
      {stations && <JourneyRail stations={stations} />}
      <MissingMerchantsNotice missingMerchantKeys={missingMerchantKeys} />
      <BlockedDocumentsNotice
        blockedFamilies={blockedFamilies}
        reviewHref={reviewHref}
      />
      {/*
        ABOVE the cards while statements are still being processed: the questions
        below are answerable now, but the customer needs to know why answering them
        all will not immediately produce a figure. Nothing is hidden — only the
        authorise control is withheld, and it lives on the all-answered branch above.
      */}
      {awaitingProcessing ? <CheckingNotice /> : null}
      {/* WHICH CASE IS THIS? The page never said, and on 10 Sep 2026 an older
          sign-in link opened an EMPTY case whose screen — the checking notice
          beside one question — was indistinguishable from a failed parse. A
          count and a date settle it in a glance.

          ⛔ A COUNT AND A DATE ONLY: no filename, no storage path, no money. */}
      {loaded.kind === "ready" ? (
        <p className="text-muted-foreground text-sm">
          From the {loaded.fileCount} statements you sent on{" "}
          {new Date(loaded.uploadedAt).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "long",
            year: "numeric",
          })}
          .
        </p>
      ) : null}
      <StatementOpenerProvider
        ownership={{ kind: "session", leadId: selectedCase.leadId }}
        batchId={sourceBatchId}
        fileNames={sourceFileNames}
        sourceBatches={sourceBatches}
        fileFamilies={sourceFileFamilies}
      >
        {vanSetup.decided ? (
          <VanSetup
            ownership={sessionOwnership}
            van={vanSetup.van}
            decided={vanSetup.decided}
            privateUsePercent={vanSetup.privateUsePercent}
            details={vanSetup.details}
            taxYear={selectedCase.taxYear}
          />
        ) : null}
        <CisFiguresSummary draft={cisDraft} />
        {loaded.kind === "ready" ? (
          <StatementCoverage
            files={loaded.coverageFiles}
            taxYear={selectedCase.taxYear ?? ""}
            ownership={sessionOwnership}
          />
        ) : null}
        <ExpenseFormPage
          ownership={sessionOwnership}
          form={expenseForm}
          proposals={proposals}
          applied={applied}
          ledgerRows={ledgerRows}
          presentation="review"
          manualVanEligible={canAddVanCost}
          runnerQuestionCount={surface.runnerQuestions.length}
          vanPurchasePence={vanPurchasePence}
          financeProvider={
            vanSetup.details?.onFinance
              ? vanSetup.details.financeProvider
              : null
          }
        />
        {/* No empty card, no heading, when the cards cover everything
            outstanding — most visibly once a later task teaches
            buildExpenseForm one of the kinds this still hands to the runner. */}
        {runnerQuestions.length > 0 ? (
          <LiveQuestionsFlow
            ownership={sessionOwnership}
            initialQuestions={runnerQuestions}
          />
        ) : null}
      </StatementOpenerProvider>
    </main>
  );
}
