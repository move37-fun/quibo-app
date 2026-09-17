import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { StatementUploadForm } from "@/components/bank-statements/StatementUploadForm";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { ParseProgressList } from "@/components/upload/ParseProgressList";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import {
  furthestPosition,
  journeyStationsFrom,
  positionFromArtifacts,
  stepPathFor,
} from "@/lib/journey/stations";
import { redirectTargetForStep } from "@/lib/journey/step-guard";

// Per-token live state (validity / expiry) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Send us your bank statements | Quibo",
  description:
    "Securely send Quibo the bank and credit card statements behind your CIS refund.",
  // No public or shared link should be indexed.
  robots: { index: false, follow: false },
};

/**
 * The bank documents station of the tokenised journey.
 *
 * SPLIT OUT OF /upload/[token] ON 14 SEP 2026. That page carried both document
 * families at once while the rail modelled them as two stations, so the rail
 * was wrong about where a subbie stood and the CIS half ended with no route
 * onward. One page per station is what makes the rail literally true.
 *
 * ⚠️ ONE ONWARD CONTROL PER WORLD, AND WHICH COMPONENT OWNS IT DIFFERS.
 * The next station, `ai_review`, is a wait rather than a task, so the route
 * onward is a link rather than a form action. Two components can draw it:
 * `ParseProgressList`'s own step gate, and (since 16 Sep 2026)
 * `StatementUploadForm`'s sent panel, which before that ended in "Add another
 * account" and nothing else — a subbie who had finished could reach the review
 * step only by reloading, which correctly re-serves this page and so disagreed
 * with a rail that had already moved on (reported as a wrong page title, not a
 * wrong page).
 *
 * ⛔ THEY DO NOT SIT ON DIFFERENT STATES OF THE SCREEN. An earlier version of
 * this comment claimed they did (still parsing vs. just finished sending); they
 * do not, because the list renders as soon as the poll returns the new batch's
 * files as `waiting`, which is the same moment the sent panel appears. So on
 * the stepped journey the form owns the control and the list is passed `null`
 * to say it is terminal, and while the flag is off the form's own `nextHref` is
 * withheld (/review 404s there) and the list keeps the gated Next it has today.
 * Either way exactly one control renders. Both destinations come from
 * `stepPathFor`, never a hand-built path.
 *
 * ⚠️ RENDERS FOR `used` AS WELL AS `valid`. Single use is a property of the CIS
 * submission, which carries UTR, NI number and date of birth and is claimed
 * atomically. Bank statements are explicitly repeatable, one batch per account,
 * and most people reaching this page have already spent the CIS half. Expiry is
 * what bounds this, and it closes both halves.
 *
 * This route needs no addition to CONSENT.CREDENTIAL_ROUTE_PREFIXES: that list
 * matches on the `/upload` prefix, so analytics suppression is inherited.
 */
export default async function BankUploadPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);

  // A guessed token should look like a page that does not exist.
  if (result.status === "not_found") notFound();

  // Stage 4 consolidates all paperwork on the CIS route. Keep this URL as a
  // compatibility door for old texts, bookmarks and open tabs, but serve only
  // the one current upload page in the stepped journey. Token validation stays
  // before the redirect so a guessed credential still reveals nothing.
  if (TOKEN_JOURNEY_STEPPED) {
    redirect(`/upload/${encodeURIComponent(token)}/cis`);
  }

  // Resolved through `findLeadForUnexpiredToken`, which deliberately ignores
  // `submitted_at`: the subbie most in need of the rail is the one whose CIS
  // half resolveToken already reports as `used`.
  const progressLeadId =
    result.status === "expired"
      ? null
      : await getCisDocumentStore().findLeadForUnexpiredToken(token);

  const artifacts = progressLeadId
    ? await loadCaseArtefacts(progressLeadId)
    : null;

  // ⚠️ CURRENTLY UNREACHABLE, ON PURPOSE, AND KEPT ANYWAY.
  //
  // `redirectTargetForStep` always SERVES `bank_documents`, at every position,
  // because this station's input is the subbie's own files: they may come here
  // whenever they like, exactly as they may go back to the CIS step. So this
  // branch cannot fire today and there is no test for it, because there is
  // nothing to provoke.
  //
  // It stays because `redirectTargetForStep` is the ONE definition of where a
  // request belongs. Calling it means this page follows that rule wherever it
  // goes next; deleting the call would bake today's exemption into a second
  // place, which is the drift the single definition exists to prevent.
  //
  // (An earlier version of this comment described the ahead-redirect as live
  // behaviour here. It never was, after the exemption landed, and a comment
  // asserting a guard that cannot run is worse than no comment.)
  //
  // `redirect()` throws `NEXT_REDIRECT` and must stay outside any try/catch;
  // there is none here.
  if (TOKEN_JOURNEY_STEPPED && artifacts) {
    const target = redirectTargetForStep(
      "bank_documents",
      positionFromArtifacts(artifacts),
      token,
    );
    if (target) redirect(target);
  }

  // Records that the step was opened, which no artefact can show. BELOW the
  // redirect check on purpose (FIX 2, 15 Sep 2026): `redirect()` throws, so
  // recording here first would still have written a `bank_documents` visit
  // for a request the guard immediately bounced away — inflating the
  // drop-off metric this call exists to produce, in the direction that looks
  // like success. Reached only for a request this page actually serves.
  if (progressLeadId)
    await recordStationVisit(progressLeadId, "bank_documents");

  const knowledge = progressLeadId
    ? artifacts
      ? ({ kind: "known", artifacts } as const)
      : ({ kind: "unreadable" } as const)
    : ({ kind: "no_lead" } as const);
  // THE PAGE PARTICIPATES, exactly as the calculator's rail already does.
  // Artefacts alone would leave the rail on `cis_documents` while the subbie
  // stands on the bank step; `furthestPosition` takes the later of the two, so
  // being here is enough to light this station and the rail still never walks
  // backwards.
  const stations = artifacts
    ? journeyStationsFrom(
        knowledge,
        furthestPosition("bank_documents", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          stepped: TOKEN_JOURNEY_STEPPED,
          // The page you are ON. The position above stays the furthest the case
          // has reached, so the rail is still monotone; this is what stops it
          // lighting a station you are not standing on.
          //
          // ⛔ CONDITIONAL ON THE FLAG, UNLIKE /cis, /review AND /return, WHICH
          // PASS IT UNCONDITIONALLY. This page has NO flag gate: it is the only
          // document station that renders in the un-stepped production world
          // too, where there is no one-page-per-station journey and the
          // artefacts are the only honest answer to "where am I". Pinning the
          // marker here would tell a production subbie who had already sent
          // everything that they were back at the bank step. `/upload/[token]`
          // omits `here` entirely for the same reason, and `/questions` is
          // conditional exactly like this one.
          here: TOKEN_JOURNEY_STEPPED ? "bank_documents" : undefined,
          nav: { kind: "token", token, here: "bank_documents" },
        },
      )
    : null;

  return (
    <main className="relative min-h-dvh overflow-hidden">
      {/* Signature glow, anchored to the very top, behind the navbar. */}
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
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Send us your bank statements
          </h1>
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            Still your own private link. Add your bank statements, and your
            credit card statements if you use one for work, and we&apos;ll find
            what counts towards your refund.
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
        {stations && (
          <div className="mb-10">
            <JourneyRail stations={stations} />
          </div>
        )}

        {/* Gated exactly like the form below, and NOT on `valid` alone: the
            route behind it resolves the lead through
            `findLeadForUnexpiredToken`, which answers for a `used` token, and a
            subbie who has already sent their CIS documents is the likeliest
            person watching this. It renders nothing until it has something true
            to say, so it needs no second state check. */}
        {result.status !== "expired" && (
          // ⛔ TERMINAL ON THE STEPPED JOURNEY, BECAUSE THE FORM OWNS THE
          // ONWARD CONTROL THERE — "ONE ONWARD CONTROL, NEVER TWO THAT
          // DISAGREE", ParseProgressList's own rule by name. Its sent panel's
          // "Next: see what we found" appears the moment a send finishes,
          // which is the SAME moment this list first has something to report
          // (the poll returns the new batch's files as `waiting`), so a step
          // gate here would be a second control on the same screen. `null`
          // rather than omitting the prop: omitting re-enables the legacy
          // "Check what we found" anchor, which points at /questions and would
          // jump a subbie straight past the review step they are meant to see
          // next. A returning subbie who sends nothing still has a route — the
          // rail links the `ai_review` station, /upload/<token>/review while
          // the flag is on.
          //
          // ⚠️ AND THE UN-STEPPED WORLD IS LEFT EXACTLY AS IT IS. The
          // duplication above cannot happen there: the form's own `nextHref`
          // is withheld while the flag is off, since /review 404s. So
          // production keeps the gated Next it has today, pointing at
          // /questions, and this fix changes only the screen that has the
          // defect. `stepPathFor` rather than a hand-built path, for the same
          // reason as the form's prop below: one definition of where a subbie
          // is sent.
          //
          // Safe to hand over at all because the auto-advance effect that used
          // to navigate on mount is gone (removed 15 Sep 2026 — both
          // production mounters already passed `autoAdvance={false}`, so
          // removing it changed nothing live; see ParseProgressList.tsx).
          <div className="mb-10">
            <ParseProgressList
              token={token}
              nextHref={
                TOKEN_JOURNEY_STEPPED
                  ? null
                  : stepPathFor("questions", token, {
                      stepped: TOKEN_JOURNEY_STEPPED,
                      formReachable: PAPER_POST_FLOW_ENABLED,
                    })
              }
              // Gabriel, staging, 15 Sep 2026: "please hide the CIS
              // statements that were sent in the previous step" — the
              // subbie completed that station one page ago, and this page's
              // own form is what they came here to use. Every other mount
              // (review, questions) keeps the default, because those are the
              // steps where the subbie is looking at everything we hold.
              showCis={false}
            />
          </div>
        )}

        {result.status === "expired" ? (
          <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
            <h2 className="text-xl font-bold">This link has expired</h2>
            <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
              For your security, upload links last {UPLOAD_TOKEN_TTL_DAYS} days.
            </p>
            {/* Asking them to contact us is only useful with something to press,
                and a plain anchor rather than <Link> for the same reason as every
                other navigation off a token page: the path is a credential. */}
            <p className="text-muted-foreground mx-auto mt-4 max-w-sm text-sm">
              <a href="/contact" className="underline">
                Get in touch
              </a>{" "}
              and we will sort it out.
            </p>
          </div>
        ) : (
          // ⛔ NO `onDone` / `onSkip`. This is a Server Component, and passing
          // ANY function to a Client Component prop throws at render as the
          // masked React error #441. A no-op arrow is still a function. The
          // form shows its own acknowledgement instead, and `nextHref` (a
          // STRING, not a callback) gives that acknowledgement a way onward.
          <StatementUploadForm
            ownership={{ kind: "token", token }}
            // ⛔ THROUGH `stepPathFor`, NEVER A HAND-BUILT PATH. It is "the one
            // definition" of where each station lives (see its doc comment), and
            // what a second copy would drift about is where a paying customer is
            // sent. It already returns null while the stepped journey is off —
            // /review 404s there — so this needs no flag ternary of its own; the
            // prop takes `string | undefined`, hence the null conversion.
            nextHref={
              stepPathFor("ai_review", token, {
                stepped: TOKEN_JOURNEY_STEPPED,
                formReachable: PAPER_POST_FLOW_ENABLED,
              }) ?? undefined
            }
          />
        )}

        <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
          Your details are encrypted and only used to check your CIS refund.
          Never share this link with anyone else.
        </p>
      </section>

      <Footer />
    </main>
  );
}
