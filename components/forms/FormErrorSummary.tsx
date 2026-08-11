"use client";

import { useEffect, useRef } from "react";
import { useFormContext, useFormState } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The single live region for a failed submit.
 *
 * Replaces one `role="alert"` per field: a blank submit on the prepare-to-post form used
 * to insert roughly nineteen assertive announcements at once, which a screen reader
 * either interrupts itself over or mostly drops — so the subbie learned nothing
 * actionable about a form they must complete correctly for a legal filing.
 * `FormMessage` is now passive text; this is the only thing that speaks.
 *
 * The shape follows the GOV.UK Design System error summary, which is the canonical
 * pattern for this domain: summarise at the top, take focus, offer a way into each
 * problem. One deliberate deviation — entries are GROUPED BY MESSAGE. Eleven separate
 * "Please answer Yes or No." links are a list nobody can navigate; one row carrying a
 * count, which focuses the first field behind it, is usable.
 *
 * Mount it inside a `<Form>`, as the first thing in the `<form>`, on any form where a
 * failed submit is reachable and can produce more than one error. Deliberately NOT
 * mounted on two:
 *   - `DeclarationGate` — its submit is disabled until all four statements are ticked,
 *     so a failed submit cannot happen through the UI and this would be dead code.
 *   - The calculator's input step — at most two errors, and its form belongs to the
 *     container rather than the step.
 *
 * The host form MUST set `shouldFocusError: false`. RHF's default moves focus to the
 * first invalid field at the same moment this moves focus to itself, and which one wins
 * would come down to effect ordering — the kind of thing that passes a test and flickers
 * in a browser.
 */
function FormErrorSummary({
  className,
  heading = "There is a problem",
}: {
  className?: string;
  heading?: string;
}) {
  const { setFocus } = useFormContext();
  const { errors, submitCount } = useFormState();
  const ref = useRef<HTMLDivElement>(null);

  // Group by message. The field NAMES differ, but the message is what the customer
  // reads, and eleven identical rows help nobody. Object key order follows the schema's
  // declaration order, so the first name in a group is the first one on screen.
  const groups = new Map<string, string[]>();
  for (const [name, error] of Object.entries(errors)) {
    const message = typeof error?.message === "string" ? error.message : null;
    if (!message) continue;
    groups.set(message, [...(groups.get(message) ?? []), name]);
  }

  const total = [...groups.values()].reduce((n, names) => n + names.length, 0);

  // Re-focus on EVERY failed submit, not only the first. `submitCount` is the trigger
  // rather than `isSubmitted`, which stays true once set — a customer who fixes one
  // answer and submits again would otherwise get silence.
  useEffect(() => {
    if (submitCount > 0 && total > 0) {
      ref.current?.focus();
    }
  }, [submitCount, total]);

  if (submitCount === 0 || total === 0) {
    return null;
  }

  return (
    <div
      ref={ref}
      role="alert"
      // tabIndex -1 makes it programmatically focusable without putting it in the tab
      // order — the customer should not have to tab past it on the way back down.
      tabIndex={-1}
      data-slot="form-error-summary"
      className={cn(
        "rounded-2xl border border-destructive/40 bg-destructive/5 p-4",
        "outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        className,
      )}
    >
      <p className="text-sm font-bold text-destructive">
        {heading} — {total} {total === 1 ? "answer needs" : "answers need"} your
        attention
      </p>
      <ul className="mt-2 grid gap-1">
        {[...groups.entries()].map(([message, names]) => (
          <li key={message}>
            <Button
              type="button"
              variant="subtle-link"
              size="block"
              className="w-auto text-destructive"
              onClick={() => setFocus(names[0])}
            >
              {message}
              {names.length > 1 ? ` (${names.length})` : ""}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export { FormErrorSummary };
