import { Check } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CisStatementUploadForm } from "@/components/cis-documents/CisStatementUploadForm";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
} from "@/lib/journey/stations";

// Per-token live state (validity / single-use) — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Upload your CIS documents | Quibo",
  // CIS statements only. The identity questions (UTR, NI number) left this page
  // on 10 Sep 2026 and the bank statements left it on 14 Sep 2026, so the old
  // wording described a page that no longer exists.
  description:
    "Securely send Quibo your CIS statements on your own private link.",
  // No public/shared link should be indexed.
  robots: { index: false, follow: false },
};

// Friendly, reassuring panel for an expired or already-used link (not a 404 — the link
// was real, so we explain rather than alarm). A genuinely unknown token 404s instead.
//
// ⛔ BOTH PANELS ASK THE SUBBIE TO CONTACT US, SO BOTH MUST GIVE THEM A WAY TO.
// "Ask Quibo for a fresh one" and "just message Quibo" were the only instructions on
// these screens and there was nothing to press, on the two states a subbie reaches
// precisely when they are trying to get back into a claim that already holds their
// documents. The link is built in here rather than passed in, so a third panel added
// later cannot forget it.
function MessagePanel({ title, body }: { title: string; body: string }) {
  return (
    <div className="border-border bg-card rounded-3xl border p-8 text-center shadow-sm shadow-black/5">
      {/* Decorative brandmark — aria-hidden, since {title} states the outcome. */}
      <span className="tb-mark mx-auto flex h-11 w-11 items-center justify-center rounded-full">
        <Check aria-hidden className="size-5" strokeWidth={3} />
      </span>
      <h2 className="mt-4 text-xl font-bold">{title}</h2>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
        {body}
      </p>
      {/* A PLAIN ANCHOR, NEVER <Link>, for the same reason every other navigation on
          this page is one: the /upload path IS a credential, and only a document
          navigation guarantees a resident fbevents.js does not carry it onward as a
          referrer. */}
      <p className="text-muted-foreground mx-auto mt-4 max-w-sm text-sm">
        <a href="/contact" className="underline">
          Get in touch
        </a>{" "}
        and we will sort it out.
      </p>
    </div>
  );
}

export default async function UploadPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const result = await getCisDocumentStore().resolveToken(token);

  // A guessed/bogus token should look like a page that doesn't exist (no info leak).
  if (result.status === "not_found") notFound();

  // "Where is my case?" — the gap Aaron raised on 3 Jul 2026. Resolved through
  // `findLeadForUnexpiredToken`, which deliberately ignores `submitted_at`: the
  // subbie most in need of this rail is the one who has ALREADY submitted, and
  // resolveToken reports them as `used`.
  //
  // Null at any step means no rail, never a default one. An unreadable count
  // set would render as "we're waiting for your documents", which to someone who
  // uploaded last week reads as though we lost them.
  const progressLeadId =
    result.status === "expired"
      ? null
      : await getCisDocumentStore().findLeadForUnexpiredToken(token);

  // Records that the step was opened, which no artefact can show. A subbie who
  // opens this page and uploads nothing is otherwise indistinguishable from one
  // who never clicked their link, and that gap is the drop-off signal itself.
  if (progressLeadId) await recordStationVisit(progressLeadId, "cis_documents");

  const artifacts = progressLeadId
    ? await loadCaseArtefacts(progressLeadId)
    : null;
  // `unreadable` when a lead exists but the counts failed, so the rail draws
  // nothing rather than claiming we are still waiting for documents.
  const knowledge = progressLeadId
    ? artifacts
      ? ({ kind: "known", artifacts } as const)
      : ({ kind: "unreadable" } as const)
    : ({ kind: "no_lead" } as const);
  // THE PAGE PARTICIPATES, exactly as the calculator's rail already does, so
  // standing on the CIS step lights that station even before anything arrives.
  // `furthestPosition` takes the later of the two, so the rail still never
  // walks backwards for a subbie whose artefacts are already ahead.
  const stations = artifacts
    ? journeyStationsFrom(
        knowledge,
        furthestPosition("cis_documents", positionFromArtifacts(artifacts)),
        {
          formReachable: PAPER_POST_FLOW_ENABLED,
          stepped: TOKEN_JOURNEY_STEPPED,
          nav: { kind: "token", token, here: "cis_documents" },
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
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Send us your CIS documents
          </h1>
          {/* ONE FAMILY PER PAGE since 14 Sep 2026. The bank statements moved to
              /upload/[token]/bank so the rail's two document stations each have
              a page of their own; the link itself is unchanged and still
              repeatable for the bank half. */}
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            This is your own private link. Start with your CIS statements: we
            ask for your bank statements on the next step.
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-xl px-5 py-10 sm:py-14">
        {/* Above the forms on purpose: someone returning to this link is here to
            find out where their case stands, not to upload again. Absent
            entirely when the stations could not be established — see the null
            handling above. */}
        {stations && (
          <div className="mb-10">
            <JourneyRail stations={stations} />
          </div>
        )}

        {/*
          The per-file detail under the coarse stage: which statements we have read,
          how many payments we found, and how many merchants they grouped into. It is
          also where a subbie is told an AI does that reading and that the check is
          theirs — the upload consent line says only "store and check", so this
          screen carries the disclosure.

          GATED EXACTLY LIKE THE BANK-STATEMENT SECTION BELOW (`!== "expired"`), and
          NOT on `valid` alone. `resolveToken` reports `used` once the CIS submission
          is claimed, and that subbie — the one who has already handed over their
          identity and statements — is the likeliest person to be watching this. The
          route behind it resolves the lead through `findLeadForUnexpiredToken`,
          which deliberately ignores `submitted_at`, so it answers for a `used`
          token; gating the list on `valid` would have hidden it from precisely the
          person it was built for.

          It renders nothing at all until it has something true to say — including
          when no batch has been uploaded yet — so it needs no second state check.

          ⛔ `autoAdvance={false}` IS LOAD-BEARING, NOT A PREFERENCE.
          Categorisation reads `done` for the whole of the common returning
          state, so the default would navigate to /questions on mount: the rail's
          own "CIS documents" link would bounce straight back out, and so would
          the "Next: send your bank statements" button below. A plain boolean,
          never a callback: this is a Server Component.
        */}
        {result.status !== "expired" && (
          <div className="mb-10">
            <ParseProgressList token={token} autoAdvance={false} />
          </div>
        )}

        {/*
          ⚠️ THE IDENTITY FORM IS GONE FROM HERE — 10 Sep 2026, and this is the change
          the whole redirect depends on. This page used to LEAD with
          `CisUploadForm`: UTR, NI number, date of birth, address. Every captured subbie
          now lands here immediately after giving their name and phone, so that form
          would have put the highest-friction question in the product at the highest-
          intent moment of the journey — and a subbie rarely has their UTR to hand.

          Identity is not deleted, it MOVED, and it moved to where the dashboard path
          already asks it: prepare-return, AFTER payment. Gabriel, 10 Sep 2026: "Save
          the UTR and National Insurance form for last to help convert users."

          ⛔ `CisUploadForm` ITSELF IS NOT DELETED. It is still the identity-bearing
          submission reached from the lead-form/WhatsApp journey, and it is the only
          thing that claims the token. Check its other call sites before touching it.
        */}
        {result.status === "valid" ? (
          // Files only, proved by the token: no identity, and the token is NOT spent,
          // so this link keeps working and the subbie can come back to it.
          // ⛔ NO `onDone`/`onSkip` — AND NOT BECAUSE THEY WOULD DO NOTHING.
          // This file is a Server Component, and passing ANY function to a
          // Client Component prop throws at render: "Event handlers cannot be
          // passed to Client Component props". A no-op arrow is still a
          // function, so `onDone={() => {}}` — exactly what used to sit here —
          // 500ed this page on every load, reaching the browser as the
          // deliberately masked React error #441. It type-checks, and the jsdom
          // tests render the form directly rather than across an RSC boundary,
          // so neither tsc nor the suite could see it.
          //
          // Both props are optional for this reason. One page, so there is no
          // next step to advance to and nothing to skip past: the form shows
          // its own "Statements received" acknowledgement instead, and renders
          // no skip control.
          <CisStatementUploadForm ownership={{ kind: "token", token }} />
        ) : result.status === "expired" ? (
          <MessagePanel
            title="This link has expired"
            body={`For your security, upload links last ${UPLOAD_TOKEN_TTL_DAYS} days.`}
          />
        ) : (
          <MessagePanel
            title="Thanks. We've already got your documents"
            body="This link has already been used. If you think something is missing, tell us and we will take another look."
          />
        )}

        {/* ⚠️ ALWAYS PRESENT, NEVER GATED ON A SUCCESSFUL UPLOAD. A subbie with
            no CIS statements to hand still has to reach the bank step, and this
            is what makes "I submitted and there was no way onward" (James, 14
            Sep 2026) unreachable rather than merely fixed.

            Withheld only on an expired link, where the next page would refuse
            them too.

            A plain anchor through Base UI's `render` prop, never a <Link>:
            /upload paths are credentials and only a document navigation drops a
            resident fbevents.js. */}
        {result.status !== "expired" && (
          <div className="mt-10 text-center">
            <Button
              className="w-full sm:w-auto"
              render={<a href={`/upload/${encodeURIComponent(token)}/bank`} />}
            >
              Next: send your bank statements
            </Button>
          </div>
        )}

        {/*
          REMOVED (28 Aug 2026): the footnote sign-in line that used to sit here.
          It offered to "follow your claim without this link" via a /signup link
          — friction (typing an address we already hold) and, once a successful
          CIS upload renders NextStepsPanel above with its own one-tap sign-in
          button, a second, competing prompt on the same page. Two routes onward
          is worse than one; NextStepsPanel is now the only door.
        */}

        <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
          Your details are encrypted and only used to check your CIS refund.
          Never share this link with anyone else.
        </p>
      </section>

      <Footer />
    </main>
  );
}
