import { CASE_RESPONSE_TIME } from "@/config/case-status";
import {
  type JourneyRailModel,
  type JourneyStationNav,
  type JourneyStationState,
  journeyCaption,
} from "@/lib/journey/stations";
import { cn } from "@/lib/utils";

/**
 * The journey rail: where a subbie is, and how much is left.
 *
 * Replaced the three-stage `CaseProgress` panel on 2026-09-14. That panel
 * reported where OUR work stood; this reports where the SUBBIE is, which is the
 * question James could not answer on the done screen while the panel was on it.
 *
 * NO FIGURES. Reachable from a link with no account behind it, so it says where
 * the case is and never what it is worth.
 *
 * Plain function component: no hooks, no data access, no `server-only` in its
 * graph, so a Server Component page and the client calculator can both render
 * it. Props stay serialisable: a station's destination (`nav`) is plain data,
 * opened as a document navigation rather than a function prop, which would trip
 * `test/no-function-props-from-server-components.test.ts`.
 */
/**
 * A station label that can be opened.
 *
 * ⛔ A PLAIN ANCHOR, NEVER A `<Link>` OR A `router.push`. Every destination
 * here is under /upload, whose paths ARE credentials
 * (CONSENT.CREDENTIAL_ROUTE_PREFIXES): a soft navigation would carry a resident
 * fbevents.js onto one, which is exactly what
 * test/no-soft-nav-into-internal-routes.test.ts exists to prevent. An anchor is
 * a document navigation.
 *
 * There was a second shape: a form POST to /upload/resume, for a rail drawn on
 * the calculator where the token was deliberately absent. Stage 1 removed the
 * lead id it posted, and the route it posted to, so every rail now draws on a
 * page that already holds the token.
 */
function StationLabel({
  nav,
  label,
  className,
}: {
  nav: JourneyStationNav | undefined;
  label: string;
  className: string;
}) {
  if (!nav) return <span className={className}>{label}</span>;

  return (
    <a
      href={nav.href}
      className={cn(className, "underline underline-offset-2")}
    >
      {label}
    </a>
  );
}

function StationMarker({ state }: { state: JourneyStationState }) {
  return (
    <span
      aria-hidden
      data-state={state}
      className={cn(
        "h-1.5 flex-1 rounded-full border border-transparent",
        state === "done" && "bg-primary",
        state === "current" &&
          "bg-primary ring-2 ring-primary/40 ring-offset-2 ring-offset-background",
        state === "upcoming" && "bg-border",
        state === "passed_without_sending" &&
          "border-dashed border-primary/50 bg-transparent",
      )}
    />
  );
}

export function JourneyRail({ stations }: { stations: JourneyRailModel[] }) {
  if (stations.length === 0) return null;

  const current = stations.find((s) => s.state === "current");
  const cisDocuments = stations.find((s) => s.station === "cis_documents");
  const bankDocuments = stations.find((s) => s.station === "bank_documents");
  const groupDocuments =
    cisDocuments?.groupedWithNext === true && bankDocuments !== undefined;

  return (
    <section
      data-slot="journey-rail"
      aria-label="Your progress"
      className="w-full"
    >
      <ol className="flex items-start gap-1.5">
        {stations.map((entry) => {
          if (entry.station === "bank_documents" && groupDocuments) return null;
          if (
            entry.station === "cis_documents" &&
            groupDocuments &&
            cisDocuments &&
            bankDocuments
          ) {
            const documentCurrent =
              cisDocuments.state === "current" ||
              bankDocuments.state === "current";
            return (
              <li
                key="documents"
                data-station="documents"
                aria-current={documentCurrent ? "step" : undefined}
                className="flex flex-1 flex-col gap-1.5"
              >
                <span className="flex gap-0.5">
                  <StationMarker state={cisDocuments.state} />
                  <StationMarker state={bankDocuments.state} />
                </span>
                <StationLabel
                  nav={cisDocuments.nav ?? bankDocuments.nav}
                  label="Documents"
                  className={cn(
                    "text-[11px] leading-tight sm:text-xs",
                    documentCurrent && "font-semibold",
                    !documentCurrent && "font-medium",
                    !documentCurrent &&
                      cisDocuments.state === "upcoming" &&
                      bankDocuments.state === "upcoming"
                      ? "text-muted-foreground"
                      : "text-foreground",
                  )}
                />
              </li>
            );
          }
          return (
            <li
              key={entry.station}
              data-state={entry.state}
              aria-current={entry.state === "current" ? "step" : undefined}
              className="flex flex-1 flex-col gap-1.5"
            >
              {/* The bar is the marker. The four states differ by shape and
                typography, not colour alone: done is solid, current is solid
                with a ring and bolder label, upcoming is muted, and passed
                without sending has a dashed border. */}
              <StationMarker state={entry.state} />
              <StationLabel
                nav={entry.nav}
                label={entry.label}
                className={cn(
                  "text-[11px] leading-tight sm:text-xs",
                  entry.state === "current" && "font-semibold",
                  entry.state !== "current" && "font-medium",
                  entry.state === "upcoming"
                    ? "text-muted-foreground"
                    : "text-foreground",
                )}
              />
            </li>
          );
        })}
      </ol>

      {current && (
        <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
          {/* The WHOLE model, not `current.station`: the caption is chosen from
              whether this station's artefact has actually arrived, and the
              position alone cannot answer that. */}
          {journeyCaption(current, CASE_RESPONSE_TIME)}
        </p>
      )}
    </section>
  );
}
