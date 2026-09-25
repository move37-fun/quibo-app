import { Check } from "lucide-react";
import { JourneyHeader } from "@/components/journey/JourneyHeader";
import { JourneyRail } from "@/components/journey/JourneyRail";
import { JOURNEY_PAGE_SHELL } from "@/components/journey/shell";
import { Badge } from "@/components/ui/badge";
import { ParseProgressList } from "@/components/upload/ParseProgressList";
import {
  STATEMENT_PERIOD_LABEL,
  UPLOAD_TOKEN_TTL_DAYS,
} from "@/config/uploads";
import type { ResolveTokenResult } from "@/lib/cis-documents/store";
// `import type` only: lib/journey/header.ts carries `server-only`, and a type import is
// erased at compile time so it never reaches the client bundle.
import type { JourneyHeaderModel } from "@/lib/journey/header";
import type { JourneyRailModel } from "@/lib/journey/stations";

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

/**
 * Everything the Documents step renders below the navbar.
 *
 * EXTRACTED FROM `app/upload/[token]/page.tsx` ON 15 SEP 2026 so both the
 * flag-off index page (still the Documents station while `TOKEN_JOURNEY_STEPPED`
 * is off) and the flag-on `/upload/[token]/documents` route mount ONE definition rather
 * than two copies that drift. The caller keeps token resolution, the artefact
 * read and the rail construction, and hands the results down: this component
 * is pure presentation.
 *
 * Both route shapes render the same document manager. The caller supplies the
 * onward destination; successful uploads stay on this page so another account
 * or document family can be sent before continuing.
 *
 * `reviewHref` takes precedence when the stepped review route exists.
 * `nextHref` supplies the onward destination in the unstepped journey.
 *
 * Deriving either from a `stepped` boolean here would put a second copy of the
 * journey's shape in a presentation component, which is exactly what
 * `stepPathFor` exists to prevent.
 */
export function CisStepBody({
  token,
  status,
  stations,
  taxYear = null,
  initiallyEmpty = false,
  reviewHref,
  nextHref,
  documentUploadHref,
  header = null,
}: {
  token: string;
  status: ResolveTokenResult["status"];
  stations: JourneyRailModel[] | null;
  /**
   * The greeting, the estimate and the WhatsApp reassurance, or null when there is no
   * lead to build them from (an expired token).
   *
   * Passed in rather than loaded here: this component renders on two routes and must
   * stay free of data access, exactly as `stations` is.
   */
  header?: JourneyHeaderModel | null;
  /**
   * ⚠️ `cisDocumentsReceived` AND `cisSkipped` BOTH WENT ON 21 SEP 2026, and
   * only ever fed the skip control this step no longer has. Neither told the
   * page anything it still acts on: what CIS statements we hold is reported by
   * `ParseProgressList` from its own poll, which reads both arrival markers.
   */
  statementBatchReceived?: boolean;
  taxYear?: string | null;
  initiallyEmpty?: boolean;
  reviewHref?: string;
  nextHref?: string | null;
  documentUploadHref?: string;
}) {
  return (
    <>
      {header && (
        <div className="mx-auto w-full max-w-3xl px-5 pt-10 pb-0 sm:pt-14">
          <JourneyHeader {...header} />
        </div>
      )}

      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-4 pb-4 text-center sm:pt-6">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            Secure upload
          </Badge>
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Send us your paperwork
          </h1>
          <p className="text-muted-foreground mx-auto mt-5 max-w-xl text-lg sm:text-xl">
            Send what you have covering {STATEMENT_PERIOD_LABEL}. PDFs only, and
            every file helps us find the costs that count.
          </p>
          {status !== "expired" && (
            <p className="text-muted-foreground mx-auto mt-3 max-w-xl text-sm">
              Nothing is lost if you stop. Come back to this link any time.
            </p>
          )}
        </div>
      </section>

      {/* ⚠️ WAS `max-w-xl` UNTIL 22 SEP 2026, roughly 40% narrower than every
          other step of this journey, which is what made the Documents step
          read as a different page. It sat outside
          test/journey-shell-width.test.ts's page list (the shell lives in this
          component, not in either route), so nothing caught it. That test now
          covers this file too. */}
      <section className={JOURNEY_PAGE_SHELL}>
        {stations && (
          <div className="mb-10">
            <JourneyRail stations={stations} />
          </div>
        )}

        {status === "expired" ? (
          <MessagePanel
            title="This link has expired"
            body={`For your security, upload links last ${UPLOAD_TOKEN_TTL_DAYS} days.`}
          />
        ) : (
          <div id="bank-statements" className="scroll-mt-4 mb-10">
            {/* The same account manager is used on AI Review, including additions. */}
            <ParseProgressList
              token={token}
              presentation="documents"
              initiallyEmpty={initiallyEmpty}
              taxYear={taxYear}
              showAddMore
              nextHref={reviewHref ?? nextHref}
              documentUploadHref={documentUploadHref}
            />
          </div>
        )}

        <p className="text-muted-foreground/70 mt-5 text-center text-xs leading-relaxed">
          Your details are encrypted and only used to check your CIS refund.
          Never share this link with anyone else.
        </p>
      </section>
    </>
  );
}
