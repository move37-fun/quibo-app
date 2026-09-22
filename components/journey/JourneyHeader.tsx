import { MessageCircle } from "lucide-react";
import type { JourneyHeaderModel } from "@/lib/journey/header";

/**
 * The band above the rail on every tokenised journey step: who the subbie is, what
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
      className="border-border bg-card mb-6 rounded-xl border p-4 shadow-sm"
    >
      {firstName && (
        <p className="text-base font-semibold">Hey {firstName}, keep going.</p>
      )}

      {refundRange && (
        <p className="text-muted-foreground mt-1 text-sm">
          Your estimated refund:{" "}
          <strong className="text-foreground tabular-nums">
            {refundRange}
          </strong>
          {/* ⛔ THE HEDGE TRAVELS WITH THE FIGURE, on every surface that states one.
              This band appears on five steps, so a figure without it would be the
              most-repeated unqualified refund claim in the product. */}
          <span className="block text-xs">
            Estimate, confirm before you file.
          </span>
        </p>
      )}

      {whatsappSent && (
        <p className="text-muted-foreground mt-3 flex items-start gap-2 text-xs">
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
