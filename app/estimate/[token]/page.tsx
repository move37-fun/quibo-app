import { Check } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EstimatePanel } from "@/components/estimate/EstimatePanel";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import { loadCaseArtefacts } from "@/lib/case-status/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import {
  loadDeclaredMonthlyPay,
  loadWaitlistEstimateInputs,
} from "@/lib/estimate/store";
import { recordStationVisit } from "@/lib/events/station-visit";
import type { JourneyKnowledge } from "@/lib/journey/stations";
import {
  journeyStationsFrom,
  positionFromArtifacts,
} from "@/lib/journey/stations";

/**
 * The subbie's own estimate, reached from the link in their WhatsApp message.
 *
 * ⚠️ THE TOKEN IN THE URL IS THE POINT, AND THE ALTERNATIVE IS FORBIDDEN. The obvious
 * build — `?monthly=3000` — cannot ship: the Meta Pixel reads the full document URL on
 * page load, and app/cookie-policy/page.tsx publicly promises that Meta "never receives
 * your income, your CIS deductions, or any refund estimate". A figure in the query
 * string would falsify that published copy silently, on the one page most likely to be
 * loaded with the Pixel active. So the URL carries an OPAQUE token and the figure is
 * resolved here, on the server. Meta sees a token; the subbie sees their money. The
 * Pixel is deliberately NOT suppressed on this page — the campaign's whole conversion
 * measurement runs through it, and a token is none of the three things we promised it
 * would never get. See the campaign-3 design, decision 3.
 *
 * It is the SAME token as the upload link, not one of its own. Revocation is defined as
 * closing every door a token opens, so a second token would be a door revocation does
 * not close — and nothing dedupes unspent tokens, so it would also double the live
 * credentials per lead. `findLeadForUnexpiredToken` already exists for exactly this:
 * resolving an unexpired token to its lead without caring whether the CIS submission has
 * been used, which is what lets this page keep working after they upload.
 *
 * NOTHING IS WRITTEN HERE and no PII reaches the browser — not a name, not a phone
 * number, not the lead id. The one value that crosses is the subbie's own declared
 * monthly pay, which is the only reason the page exists.
 */

// Per-token live state (validity / expiry) plus a per-lead read — must never be cached.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your refund estimate | Quibo",
  description:
    "See what HMRC may owe you on your CIS deductions, then send your statements for the exact figure.",
  // A private link, like /upload/[token]: never indexed.
  robots: { index: false, follow: false },
};

/**
 * Friendly panel for a link that was real but has lapsed — explained, not alarmed.
 * Same shape and reasoning as /upload/[token]: a genuinely unknown token 404s instead,
 * so a guessed one cannot be told apart from a page that does not exist.
 */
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
      {/* ⛔ THE PANEL TELLS THEM TO ASK US, SO IT HAS TO GIVE THEM A WAY TO ASK.
          This screen is reached by a subbie following the link we texted them to
          get back into their own claim, and it used to render a heading and one
          sentence with nothing to press.

          A plain anchor, never <Link>: the /estimate path is a credential (it
          opens a page stating what this person earns, which is why the figure is
          behind a token at all), and only a document navigation guarantees a
          resident fbevents.js cannot carry it onward as a referrer. */}
      <p className="text-muted-foreground mx-auto mt-4 max-w-sm text-sm">
        <a href="/contact" className="underline">
          Get in touch
        </a>{" "}
        and we will sort it out.
      </p>
    </div>
  );
}

export default async function EstimatePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // Two calls, because they answer different questions and only the first can tell an
  // unknown token from a lapsed one: `findLeadForUnexpiredToken` returns null for both.
  const resolved = await getCisDocumentStore().resolveToken(token);

  // A guessed/bogus token must look like a page that doesn't exist (no info leak).
  if (resolved.status === "not_found") notFound();

  // `used` is NOT a refusal here. Single-use belongs to the CIS submission — which
  // carries UTR/NI/DOB and is claimed atomically — never to the link, and a subbie who
  // has already sent their documents is still entitled to look at their own estimate.
  // Only expiry closes this door.
  const leadId =
    resolved.status === "expired"
      ? null
      : await getCisDocumentStore().findLeadForUnexpiredToken(token);

  // Records that the step was opened, which no artefact can show.
  if (leadId) await recordStationVisit(leadId, "estimate");

  // A NULL FIGURE IS NOT AN ERROR AND MUST NOT RENDER AS ZERO. It means the lead form
  // never asked (every lead captured before the earnings question), or the read failed.
  // Either way the panel asks the question instead of asserting a £0 refund to someone
  // we invited by WhatsApp.
  const declared = leadId ? await loadDeclaredMonthlyPay(leadId) : null;
  const savedInputs = leadId ? await loadWaitlistEstimateInputs(leadId) : null;

  // The rail's own read, independent of the declared-pay read above: a lead with
  // no declared pay yet can still have a case worth showing progress on.
  const artifacts = leadId ? await loadCaseArtefacts(leadId) : null;
  // `unreadable` when a lead exists but the counts failed, so the rail draws
  // nothing rather than claiming we are still waiting for documents.
  const knowledge: JourneyKnowledge = leadId
    ? artifacts
      ? { kind: "known", artifacts }
      : { kind: "unreadable" }
    : { kind: "no_lead" };
  // THE RAIL LINKS FROM HERE TOO, exactly as it does on the three tokenised
  // pages. Without a nav source this page named "Questions" with nothing to
  // click, which is the reported bug left standing on the surface a WhatsApp
  // estimate link opens. No `furthestPosition`: this page is the estimate, not
  // a station with a step of its own, so the artefacts alone set the position.
  // `here: "estimate"` is absent from STATION_PAGES, so it yields no self-link.
  // The token is already in this page's own URL and its uploadHref carries it,
  // so this adds no exposure.
  const stations = artifacts
    ? journeyStationsFrom(knowledge, positionFromArtifacts(artifacts), {
        formReachable: PAPER_POST_FLOW_ENABLED,
        stepped: TOKEN_JOURNEY_STEPPED,
        nav: { kind: "token", token, here: "estimate" },
      })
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
            Your estimate
          </Badge>
        </div>
      </section>

      <section className="mx-auto w-full max-w-xl px-5 py-6 sm:py-10">
        {/* Above the panel: this is the answer to "where is my case?", absent
            entirely when the stations could not be established. */}
        {stations && (
          <div className="mb-6">
            <JourneyRail stations={stations} />
          </div>
        )}
        {leadId ? (
          <div className="border-border bg-card rounded-3xl border p-6 shadow-sm shadow-black/5 sm:p-8">
            {/* Only the opaque token and the subbie's own figure cross to the client —
                never the lead id. The upload href is built here from the same token
                rather than passed in, so the two pages can never point at different
                tokens. */}
            <EstimatePanel
              initialMonthlyPay={declared === null ? "" : String(declared)}
              initialInputs={savedInputs}
              uploadHref={`/upload/${token}`}
            />
          </div>
        ) : (
          <MessagePanel
            title="This link has expired"
            body={`For your security, these links last ${UPLOAD_TOKEN_TTL_DAYS} days.`}
          />
        )}
      </section>

      <Footer />
    </main>
  );
}
