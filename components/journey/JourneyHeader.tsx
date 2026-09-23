import { MessageCircle } from "lucide-react";
import type { JourneyHeaderModel } from "@/lib/journey/header";

/**
 * The hero above the rail on every tokenised journey step: who the subbie is, what
 * their claim is worth, and the reassurance that the link is also in their WhatsApp.
 *
 * Gabriel, 22 Sep 2026. All three parts answer the same drop-off: a subbie part-way
 * through uploading statements has no idea what they are doing it for, and no reason to
 * believe they can stop and come back.
 *
 * ⚠️ THE FIGURE LIVES HERE AND NOT ON THE RAIL, deliberately. `JourneyRail` carries an
 * explicit NO FIGURES rule because it is also rendered inside the calculator, where
 * there is no lead and nothing to quote. Putting money on the rail would either break
 * that mount or force a figure-less variant of it; a separate band keeps the rail's
 * rule intact and true.
 *
 * ⚠️ EVERY PART IS OPTIONAL AND THE COMPONENT RENDERS NOTHING WHEN ALL ARE ABSENT. A
 * lead with no declared figure and no name is normal (every lead captured before the
 * form asked for pay), and an empty bordered box above the rail would be worse than no
 * band at all.
 *
 * Plain function component: no hooks, no data access, no `server-only` in its graph, so
 * a Server Component page can render it directly. Props stay serialisable for the same
 * reason `JourneyRail`'s do, and for the same test
 * (test/no-function-props-from-server-components.test.ts).
 */
export function JourneyHeader({
  firstName,
  refundRange,
  whatsappSent,
}: JourneyHeaderModel) {
  // Nothing to say: render nothing rather than an empty band. Checked before any markup
  // so the caller needs no conditional of its own.
  if (!firstName && !refundRange && !whatsappSent) return null;

  return (
    <section
      data-slot="journey-header"
      aria-label="Your claim so far"
      className="relative mb-8 overflow-hidden rounded-3xl bg-foreground px-6 py-8 text-background shadow-xl sm:px-10 sm:py-11"
    >
      <div
        aria-hidden
        className="absolute -right-16 -top-20 size-64 rounded-full bg-primary/25 blur-3xl"
      />
      {firstName && (
        <p className="relative text-lg font-semibold sm:text-xl">
          Hey {firstName}, keep going.
        </p>
      )}

      {refundRange && (
        <div className="relative mt-5">
          <p className="text-sm font-semibold uppercase tracking-widest text-primary">
            Your estimated refund:
          </p>
          <p className="mt-2 text-4xl font-bold tracking-tight tabular-nums text-background sm:text-6xl">
            {refundRange}
          </p>
          {/* ⛔ THE HEDGE TRAVELS WITH THE FIGURE, on every surface that states one.
              This band appears on five steps, so a figure without it would be the
              most-repeated unqualified refund claim in the product. */}
          <p className="mt-4 text-sm text-background/80">
            Estimate only. Confirm before you file.
          </p>
        </div>
      )}

      {whatsappSent && (
        <p className="relative mt-6 flex items-start gap-2 border-t border-background/20 pt-4 text-sm text-background/75">
          <MessageCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            We have sent this link to your WhatsApp too, so you can stop here
            and pick up where you left off.
          </span>
        </p>
      )}
    </section>
  );
}
