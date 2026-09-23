import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { JourneyHeader } from "@/components/journey/JourneyHeader";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { JOURNEY_PAGE_SHELL } from "@/components/journey/shell";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { ParseProgressList } from "@/components/upload/ParseProgressList";
import { VanSetup } from "@/components/upload/VanSetup";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import { normalizeE164 } from "@/lib/admin/phone";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import { loadJourneyHeader } from "@/lib/journey/header";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
  stepPathFor,
} from "@/lib/journey/stations";
import { redirectTargetForStep } from "@/lib/journey/step-guard";
import { getLeadStore } from "@/lib/leads/store";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { questionId } from "@/lib/live-questions/types";

// Per-token live state (validity / parse progress) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Reading your statements | Quibo",
  description:
    "We're reading the statements you sent and sorting them into categories.",
  // The URL IS the credential. No public/shared link should be indexed.
  robots: { index: false, follow: false },
};

/**
 * The AI review station of the STEPPED tokenised journey.
 *
 * TASK 6, 15 SEP 2026. Before this route existed, "N places ready for you to
 * check" — the categorise line inside `ParseProgressList` — was the last thing
 * that ever happened on this screen while a subbie waited: nothing told them to
 * press on, and the auto-advance effect that used to send them to /questions on
 * its own read `done` for the whole of the common returning state, which made
 * both document steps' own onward links visible no-ops (see the removal note
 * on `ParseProgressList.tsx`). This page is the wait itself, made into a place,
 * with its own explicit Next.
 *
 * ⛔ GATED ON THE FLAG, FIRST, BEFORE ANY OTHER WORK. Reachable directly, not
 * only via the redirector at `/upload/[token]`, so it must 404 the same way its
 * sibling stations already do while the flag is off — the route exists in the
 * tree either way, and only the flag decides whether it answers.
 */
export default async function ReviewStepPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!TOKEN_JOURNEY_STEPPED) notFound();

  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);

  // A guessed/bogus token should look like a page that doesn't exist.
  if (result.status === "not_found") notFound();

  // "Where is my case?" — resolved through `findLeadForUnexpiredToken`, which
  // deliberately ignores `submitted_at`: a subbie reaching the review step has
  // almost always already spent the CIS half.
  const progressLeadId =
    result.status === "expired"
      ? null
      : await getCisDocumentStore().findLeadForUnexpiredToken(token);

  const artifacts = progressLeadId
    ? await loadCaseArtefacts(progressLeadId)
    : null;
  // Null without a lead (an expired token): nobody to greet, no figure to quote.
  const header = progressLeadId
    ? await loadJourneyHeader(progressLeadId)
    : null;
  const taxYear = progressLeadId
    ? await getLeadStore().taxYearFor(progressLeadId)
    : null;
  const vanState = progressLeadId
    ? await Promise.all([
        getLiveQuestionStore().listAnswers(progressLeadId),
        getLiveQuestionStore().listVehicles({
          kind: "lead",
          leadId: progressLeadId,
        }),
      ])
    : null;
  const rosterAnswer = vanState?.[0].find(
    (answer) =>
      answer.questionId === questionId("vehicle_roster") &&
      answer.kind === "vehicle_roster",
  );
  const rosterVehicles =
    rosterAnswer?.kind === "vehicle_roster" ? rosterAnswer.vehicles : null;
  const oneVan =
    rosterVehicles?.length === 1 && rosterVehicles[0].kind === "van";
  const van =
    rosterVehicles?.length === 0
      ? null
      : oneVan
        ? rosterVehicles[0]
        : (vanState?.[1].find((vehicle) => vehicle.kind === "van") ?? null);
  const vanDecided =
    rosterVehicles !== null && (rosterVehicles.length === 0 || oneVan);
  const privateUseAnswer = vanState?.[0].find(
    (answer) =>
      answer.questionId === questionId("vehicle_private_use", van?.id ?? ""),
  );
  const privateUsePercent =
    privateUseAnswer?.kind === "vehicle_private_use"
      ? privateUseAnswer.privateUsePercent
      : null;
  const vanDetailsAnswer = vanState?.[0].find(
    (answer) =>
      answer.questionId === questionId("van_details", van?.id ?? "") &&
      answer.kind === "van_details",
  );
  const vanDetails =
    vanDetailsAnswer?.kind === "van_details" ? vanDetailsAnswer : null;
  const vanReady =
    vanDecided &&
    (rosterVehicles?.length === 0 ||
      (privateUsePercent !== null && vanDetails !== null));

  let canTextWhenReady = false;
  if (progressLeadId) {
    try {
      canTextWhenReady = Boolean(
        normalizeE164(await getLeadStore().mobileFor(progressLeadId)),
      );
    } catch (error) {
      console.error(
        "[review] mobile lookup threw",
        error instanceof Error ? error.message : "unknown error",
      );
    }
  }

  // ⛔ NAVIGATION RULE: a request for a station AHEAD of the subbie's actual
  // position redirects to where they really are; one BEHIND it is served,
  // because going back (sending another statement later) is legitimate.
  // `TOKEN_JOURNEY_STEPPED` is already guaranteed true here (the guard at the
  // top of this function already 404s otherwise), so only `artifacts` gates
  // this. `redirect()` throws `NEXT_REDIRECT` and must stay outside any
  // try/catch — there is none here.
  if (artifacts) {
    const target = redirectTargetForStep(
      "ai_review",
      positionFromArtifacts(artifacts),
      token,
    );
    if (target) redirect(target);
  }

  // Records that the step was opened, which no artefact can show. BELOW the
  // redirect check (FIX 2, 15 Sep 2026), not before it as this used to be:
  // `redirect()` throws, so recording first would still have written an
  // `ai_review` visit for a request the guard immediately bounced away,
  // inflating the drop-off metric this call exists to produce in the
  // direction that looks like success.
  if (progressLeadId) await recordStationVisit(progressLeadId, "ai_review");

  const knowledge = progressLeadId
    ? artifacts
      ? ({ kind: "known", artifacts } as const)
      : ({ kind: "unreadable" } as const)
    : ({ kind: "no_lead" } as const);
  // THE PAGE PARTICIPATES, exactly as the document station pages do.
  // `furthestPosition` takes the later of the two, so the rail never walks
  // backwards for a subbie whose artefacts are already ahead.
  const stations = artifacts
    ? journeyStationsFrom(
        knowledge,
        furthestPosition("ai_review", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          stepped: true,
          // The page you are ON. The position above stays the furthest the case
          // has reached, so the rail is still monotone; this is what stops it
          // lighting a station you are not standing on.
          here: "ai_review",
          nav: { kind: "token", token, here: "ai_review" },
        },
      )
    : null;

  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow — anchored to the very top, behind the navbar. */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />

      <Navbar />

      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            Secure upload
          </Badge>
          {/* ⛔ THIS HEADING MUST BE TRUE IN ALL THREE STATES, AND IT TOOK TWO
              GOES. The page is reachable while nothing has been read yet (the
              common case, straight off the bank step), while reading is under
              way, and long after everything is read and sorted — a subbie
              going back to check is legitimate, see the step-guard's
              behind-is-served rule.

              "We're reading your statements" was false in the third.
              "What we found in your statements" was false in the FIRST, which
              is the primary one: it promised findings directly above
              ParseProgressList's own rows reading "Waiting to be read".

              A bare noun phrase claims nothing about progress, so it survives
              all three. The per-file rows below say where the reading has
              actually got to, which is the honest place for that. */}
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            {vanReady ? "Your statements" : "Tell us about your van"}
          </h1>
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            {vanReady
              ? "Our AI reads what you sent and groups payments for you to check before anything goes on your return."
              : "A few details help us show your van payments at the right work-use share."}
          </p>
        </div>
      </section>

      {/* One measure across every step of this journey; the reasoning for the
          value lives on the constant. */}
      <section className={JOURNEY_PAGE_SHELL}>
        {header && <JourneyHeader {...header} />}

        {stations && (
          <div className="mb-10">
            <JourneyRail stations={stations} />
          </div>
        )}

        {result.status === "expired" ? (
          <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
            <h2 className="text-xl font-bold">This link has expired</h2>
            <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
              For your security, upload links last {UPLOAD_TOKEN_TTL_DAYS} days.
            </p>
            {/* A plain anchor, never <Link>: the path is a credential. */}
            <p className="text-muted-foreground mx-auto mt-4 max-w-sm text-sm">
              <a href="/contact" className="underline">
                Get in touch
              </a>{" "}
              and we will sort it out.
            </p>
          </div>
        ) : (
          <>
            {vanState ? (
              <VanSetup
                token={token}
                van={van}
                decided={vanDecided}
                privateUsePercent={privateUsePercent}
                details={vanDetails}
                taxYear={taxYear}
              />
            ) : null}
            {/* THE WAIT ITSELF, made into a place. Its own "Next" gate (added
                Task 6) is what stops this from being the dead end the auto-advance
                effect's removal would otherwise have left behind: it stays
                disabled until categorisation reports `done`, and `done` here
                means proposals exist, never that anything has been agreed. */}
            {/*
              ⛔ THE RE-UPLOAD IS A NEW FILE, NEVER A RETRY, AND THAT IS STILL
              TRUE NOW THAT IT LIVES INSIDE THE LIST. This repository holds a
              deliberate rule that a failed parse is never re-run: re-sending is
              a fresh, irreversible disclosure of a customer's document to a
              third-party processor, and a password-protected PDF fails
              identically every time. `showAddMore` puts an "Add more" popover
              under each document family, and what it opens is a NEW batch with
              a NEW file, exactly as the bank step does. It is not a "retry"
              button beside the failed row and must never become one.

              ⚠️ THE WHOLE `StatementUploadForm` CAME OFF THE BOTTOM OF THIS PAGE
              (16 Sep 2026, Gabriel on staging): the statements were already
              sent, so a full multi-account form under them asked a subbie
              adding one late statement to describe their accounts again.

              ⚠️ ONE THING THE POPOVERS CANNOT DO, NAMED SO IT READS AS A
              DECISION RATHER THAN AN OVERSIGHT. A family with no files renders
              no group at all, so a subbie who sent only bank statements sees no
              credit-card popover here. The full two-zone form is one click away
              on the rail above (the bank station is behind them, and behind is
              always served), which is the right home for "I have a kind of
              document I have never sent before" — this control is for adding
              more of what is already listed under it.
            */}
            {vanReady ? (
              <div className="mb-10">
                <ParseProgressList
                  token={token}
                  presentation="destination"
                  showAddMore
                  documentUploadHref={`/upload/${encodeURIComponent(token)}/cis#bank-statements`}
                  nextHref={
                    stepPathFor("questions", token, {
                      stepped: true,
                      formReachable: PAPER_POST_FLOW_ENABLED,
                    }) ?? `/upload/${encodeURIComponent(token)}/questions`
                  }
                />
              </div>
            ) : null}
          </>
        )}

        {/*
          ⛔ THE "CLOSE THIS PAGE" LINE IS LOAD-BEARING COPY, NOT REASSURANCE
          FILLER. The decision not to email a subbie when their parse finishes
          (spec, "Decisions taken") is only defensible because this page tells
          them plainly that leaving is safe. As body copy, not a footnote: it
          is the one thing standing in for the email that was deliberately not
          sent.

          ⚠️ FIX 6, 15 Sep 2026: it used to promise their link "lands right
          back here", which was false the moment proposals existed — the
          index redirector (`/upload/[token]`) sends a subbie whose position
          has moved on to `/questions` instead, not back to this exact page.
          The wording below makes the weaker, always-true claim instead: the
          link always resolves to wherever the case has actually got to.
        */}
        <p className="text-muted-foreground mt-5 text-center text-sm leading-relaxed">
          {canTextWhenReady
            ? "We’ll text you when it’s ready. You can close this page and come back whenever you like."
            : "You can close this page and come back whenever you like: your link always takes you to wherever your case has got to."}
        </p>
      </section>

      <Footer />
    </main>
  );
}
