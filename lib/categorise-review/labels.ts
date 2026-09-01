/**
 * Plain-English wording for each review state.
 *
 * THE PROBLEM THIS SOLVES: the categorise report printed the internal vocabulary raw —
 * "12 merchants — 8 proposed, 1 personal, 0 unplaceable, 3 never allowable". Three of
 * those four words mean nothing to a reader who has not read `lib/expense-categorise/
 * types.ts`, and "never allowable" in particular reads as an accusation rather than as
 * "a deny-list rule matched".
 *
 * PURE AND SHARED, so the admin view and the customer view planned for the dashboard
 * cannot describe the same state differently. Wording is written for the SUBBIE, since
 * they are the harder audience and the one who will see it second — an admin reading
 * customer-facing wording loses nothing, whereas the reverse leaks jargon.
 *
 * `tone` is a semantic role, never a colour: the component maps it. A state's meaning
 * must not be carried by colour alone.
 */

import type { LineStatus } from "./types";

export type StatusTone = "claimable" | "excluded" | "attention" | "neutral";

export interface StatusLabel {
  /** Two or three words, for a chip. */
  short: string;
  /** One sentence saying what happens next. */
  explanation: string;
  tone: StatusTone;
}

export function labelFor(status: LineStatus): StatusLabel {
  switch (status.kind) {
    case "proposed":
      return {
        short: "Looks claimable",
        // "Waiting for" rather than "will be claimed": nothing is claimed until the
        // customer confirms it, and the wording must not imply otherwise.
        explanation:
          "We think this is a business cost. Waiting for the subbie to confirm it.",
        tone: "claimable",
      };
    case "personal":
      return {
        short: "Looks personal",
        explanation:
          "This looks like private spending, so we'll suggest leaving it out. The subbie can put it back in.",
        tone: "excluded",
      };
    case "unplaceable":
      return {
        short: "Couldn't tell",
        explanation:
          "We couldn't work out what this merchant sells, so the subbie will be asked.",
        tone: "attention",
      };
    case "never_allowable":
      return {
        short: "Never claimable",
        // Stated, not asked — this is the signed-off deny list, and the UI says so
        // rather than implying a judgement was made about this particular person.
        explanation:
          "HMRC never allows this kind of cost, so it's excluded automatically and the subbie is told rather than asked.",
        tone: "excluded",
      };
    case "not_categorised":
      return {
        short: "Not categorised",
        // The one state that is a PROBLEM rather than an outcome: spend here is
        // neither proposed nor excluded, so it silently leaves the tax year.
        explanation:
          "Nothing has been worked out for this merchant yet — it won't be asked about, and won't be claimed.",
        tone: "attention",
      };
    case "income":
      return {
        short: "Money in",
        explanation:
          "Money received, not spending — it isn't categorised as an expense.",
        tone: "neutral",
      };
    default: {
      const never: never = status;
      return never;
    }
  }
}

/**
 * What an admin should do next, given the whole review.
 *
 * ⚠️ NOT "approve these categories". Categorisation only ever produces proposals, and
 * only the customer's answer mints a `Confirmed` — that is what stops a suggested
 * category reaching a tax return unconfirmed. So the next action is never to accept on
 * their behalf; it is to make sure what they are ASKED is right, and then to get them
 * to answer it.
 */
export function nextActionsFor(input: {
  notCategorisedCount: number;
  unplaceableCount: number;
  attempted: boolean;
}): string[] {
  const actions: string[] = [];

  if (!input.attempted) {
    actions.push(
      "Run Categorise on this batch — nothing has been worked out for it yet.",
    );
    return actions;
  }

  if (input.notCategorisedCount > 0) {
    actions.push(
      `${input.notCategorisedCount} merchant${input.notCategorisedCount === 1 ? "" : "s"} could not be read back from storage. That spend will be neither claimed nor asked about — re-run Categorise to fix it.`,
    );
  }

  if (input.unplaceableCount > 0) {
    actions.push(
      `${input.unplaceableCount} merchant${input.unplaceableCount === 1 ? "" : "s"} the model could not place. The subbie will be asked about ${input.unplaceableCount === 1 ? "it" : "them"} — no action needed here unless you can correct the category yourself.`,
    );
  }

  actions.push(
    "Check the categories below and correct any that are wrong — the subbie is asked about whatever is proposed here.",
  );
  actions.push(
    "Then nudge them to answer their questions. Nothing reaches a return until they do.",
  );

  return actions;
}
