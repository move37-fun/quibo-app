// components/journey/ClaimSummaryBanner.tsx
/**
 * The sticky three-figure summary on a questions/review screen: ready to
 * claim, waiting on the subbie, and how many questions are left.
 *
 * ⛔ THREE FIGURES, NEVER FOUR. Do not add a combined "ready + held" total:
 * that would be the number a subbie would put on their return, and it would
 * be wrong while anything is still held. See `ExpenseForm.heldTotalPence`'s
 * own doc comment in lib/expense-form/types.ts.
 *
 * Extracted from the token questions page so the zero-hold branch below can
 * be tested on its own; it was previously inline JSX with no test of its
 * own.
 */
import { FORM_COPY, formatPence } from "@/lib/expense-form/copy";

export interface ClaimSummaryBannerProps {
  /** Σ `claimablePence` over `ready_for_draft` cards. The figure claimed today. */
  draftTotalPence: number;
  /** Σ `possiblePence` over held cards. Zero can mean "not quantifiable yet", not "nothing held". */
  heldTotalPence: number;
  /** Outstanding questions, from the review surface. Never a money figure. */
  questionsLeft: number;
  /**
   * `ExpenseForm.hasUnquantifiedHold` — whether anything is held whose amount
   * we cannot state yet.
   *
   * ⛔ REQUIRED, AND NEVER RE-DERIVED HERE. This banner used to infer it from
   * `questionsLeft > 0`, and that is a different fact: `questionsLeft` is the
   * RUNNER remainder (`surface.questions.length`), questions with no field on
   * any card. A card held on a question the card ITSELF carries (Arco's
   * clothing-type choice) contributes nothing to it, so a case whose runner
   * was empty and whose only hold was unquantifiable showed a bare "£0.00" —
   * read as "we worked it out and it is nothing", which is precisely the
   * misreading this component's zero branch exists to kill.
   *
   * ⚠️ NOT OPTIONAL, deliberately. An optional prop defaulting to the old
   * inference protects nobody — there is exactly one caller, and
   * `/dashboard/questions` renders no banner at all — while preserving the
   * bug for whoever mounts this next. The type error is the reminder.
   */
  hasUnquantifiedHold: boolean;
}

export function ClaimSummaryBanner({
  draftTotalPence,
  heldTotalPence,
  questionsLeft,
  hasUnquantifiedHold,
}: ClaimSummaryBannerProps) {
  // A zero hold is ambiguous and its two readings need different words. Held
  // cards whose `possiblePence` is null contribute nothing to the sum, so zero
  // WITH such a card means "not quantifiable yet"; zero with none is a true
  // nil and £0.00 is the honest answer.
  const holdIsUnquantified = heldTotalPence === 0 && hasUnquantifiedHold;

  return (
    <div className="border-border bg-card sticky top-2 z-10 grid grid-cols-3 gap-2 rounded-xl border p-3 text-center shadow-sm">
      <p className="text-xs text-muted-foreground">
        Ready to claim
        <strong className="mt-1 block text-sm text-foreground tabular-nums">
          {formatPence(draftTotalPence)}
        </strong>
      </p>
      <p className="text-xs text-muted-foreground">
        Waiting on you
        {holdIsUnquantified ? (
          // Not `tabular-nums`: this branch renders words, not a figure, and
          // numeric alignment would be a lie about what it is.
          <strong className="mt-1 block text-sm text-foreground">
            {FORM_COPY.heldNotYetQuantified}
          </strong>
        ) : (
          <strong className="mt-1 block text-sm text-foreground tabular-nums">
            {formatPence(heldTotalPence)}
          </strong>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        Left
        <strong className="mt-1 block text-sm text-foreground tabular-nums">
          {questionsLeft}
        </strong>
      </p>
    </div>
  );
}
