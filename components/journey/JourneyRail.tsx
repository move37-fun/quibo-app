import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperSeparator,
  StepperTitle,
} from "@/components/ui/stepper";
import { CASE_RESPONSE_TIME } from "@/config/case-status";
import { type JourneyRailModel, journeyCaption } from "@/lib/journey/stations";

/**
 * The journey rail: where a subbie is, and how much is left.
 *
 * Replaced the three-stage `CaseProgress` panel on 2026-09-14. That panel
 * reported where OUR work stood; this reports where the SUBBIE is, which is the
 * question James could not answer on the done screen while the panel was on it.
 *
 * Restyled on 2026-09-22 to the shadcn/studio `stepper-02` look, composing the
 * stateless `Stepper` primitive rather than the bar-and-label markup it
 * replaces. See docs/superpowers/specs/2026-09-21-journey-rail-stepper-design.md
 * for why the supplied stepper-02 component itself could not be adopted
 * unmodified (client-only state, a `<button>` that cannot satisfy the
 * document-navigation requirement below, and tablist semantics that would
 * claim a panel exists when the next station is a separate route).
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
 * One station: its indicator and title, wrapped in an anchor when it can be
 * opened.
 *
 * A PLAIN ANCHOR, NEVER A `<Link>` OR A `router.push`. Every destination is
 * under /upload, whose paths ARE credentials
 * (CONSENT.CREDENTIAL_ROUTE_PREFIXES): a soft navigation would carry a resident
 * fbevents.js onto one, which is what
 * test/no-soft-nav-into-internal-routes.test.ts exists to prevent. An anchor is
 * a document navigation.
 *
 * THE ANCHOR WRAPS BOTH the indicator and the title, where the old markup
 * linked the label alone. The whole step is clickable, while only its title is
 * underlined so the indicator number keeps its clean appearance.
 */
function StationBody({
  entry,
  position,
}: {
  entry: JourneyRailModel;
  position: number;
}) {
  const inner = (
    <>
      <StepperIndicator state={entry.state}>{position}</StepperIndicator>
      <StepperTitle
        state={entry.state}
        className={entry.nav ? "underline underline-offset-2" : undefined}
      >
        {entry.label}
      </StepperTitle>
    </>
  );

  if (!entry.nav) return inner;

  return (
    <a href={entry.nav.href} className="flex flex-col items-start gap-2.5">
      {inner}
    </a>
  );
}

export function JourneyRail({ stations }: { stations: JourneyRailModel[] }) {
  if (stations.length === 0) return null;

  const current = stations.find((s) => s.state === "current");
  return (
    <section
      data-slot="journey-rail"
      aria-label="Your progress"
      className="w-full"
    >
      {/* Horizontal at every width, deliberately. The primitive supports a
          CSS-only vertical mode, but five stations stacked adds roughly 240px
          above the fold, and this page has already had that complaint: see the
          note on ParseProgressList's `familiesDefaultOpen={false}` mount. */}
      <Stepper orientation="horizontal">
        {/* The final station anchors the right edge; preceding stations
            divide the remaining width and carry the separators. */}
        <StepperNav className="gap-1.5">
          {stations.map((entry, index) => (
            <StepperItem
              key={entry.station}
              state={entry.state}
              current={entry.state === "current"}
              className={
                index === stations.length - 1
                  ? "flex-none items-end text-right"
                  : undefined
              }
              data-station={entry.station}
            >
              <StationBody entry={entry} position={index + 1} />
              {index < stations.length - 1 ? (
                <StepperSeparator state={entry.state} />
              ) : null}
            </StepperItem>
          ))}
        </StepperNav>
      </Stepper>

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
