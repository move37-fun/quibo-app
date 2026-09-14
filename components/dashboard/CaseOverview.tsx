import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type CaseNextStep,
  caseNextStep,
  nextStepHref,
} from "@/lib/case-status/next-step";
import type { Question } from "@/lib/live-questions/types";

export interface CaseOverviewProps {
  /**
   * The case these questions belong to. Carried through to
   * `/dashboard/questions?case=<leadId>`, which re-checks it server-side
   * against this session's own `findAdoptableCases` result exactly as
   * `/dashboard` does — a link here can never widen into a way to reach a case
   * that was not already offered to this email.
   */
  leadId: string;
  /**
   * How many merchant/case-level proposals exist for this case's return.
   *
   * ZERO HERE MEANS "NOTHING HAS BEEN CATEGORISED YET" — it is NOT the same
   * as zero outstanding questions because everything has been answered.
   * Collapsing the two would tell a subbie their return is complete before
   * we have even started reading their bank statements — the worst thing
   * this page can say. Same instinct as computeSa103sBoxes returning `null`
   * rather than `0` for a box with no positive figure, and the admin funnel
   * keeping `null` distinct from `0` rather than inventing a conversion rate.
   */
  proposalCount: number;
  /** Questions still needing an answer (buildQuestions()/applyAnswers()'s third bucket). */
  outstanding: readonly Question[];
  /**
   * Whether this case already carries an authorisation, resolved SERVER-side
   * from `return_authorisations`.
   *
   * An artefact, deliberately, not client state. The link to the prepared
   * return used to exist only while `AuthorizationFlow` held `state === "done"`
   * in memory, so authorising and closing the tab lost it for good.
   */
  authorised?: boolean;
  /**
   * `/dashboard/return?case=…`, or null when PAPER_POST_FLOW_ENABLED is dark.
   * Read server-side like `AuthorizationFlow`'s copy of it — this component
   * never reads a flag.
   */
  preparedReturnHref?: string | null;
}

/**
 * The customer's case status. Three states, deliberately not two:
 *
 * 1. `outstanding.length > 0` — a real question is waiting, REGARDLESS of
 *    `proposalCount`. `turnover_declared` (among others) is asked
 *    unconditionally by `buildQuestions` (lib/live-questions/questions.ts)
 *    even with ZERO merchant proposals — a subbie with a clean or empty
 *    statement still gets asked it, and gating this card on
 *    `proposalCount > 0` used to hide that one question's only route in
 *    behind "nothing to answer right now",
 *    which was false for exactly the customers most likely to see it (every
 *    lead whose case has not been through the admin categorise route yet —
 *    every lead, while `EXPENSE_CATEGORISE_ENABLED` defaults off).
 * 2. `outstanding.length === 0 && proposalCount === 0` — nothing categorised
 *    AND the one unconditional question is already answered ("still
 *    reading").
 * 3. `outstanding.length === 0 && proposalCount > 0` — every question that
 *    existed (merchant-level or not) has been answered ("all done").
 *
 * States 2 and 3 both render zero questions to answer, which is exactly why
 * they must use different copy — see `proposalCount`'s doc above.
 */
export function CaseOverview({
  leadId,
  proposalCount,
  outstanding,
  // The prop name (CaseOverviewProps.authorised) stays as-is: it is matched by
  // callers and by CaseFacts.authorised below. Only this function's own local
  // binding takes the American spelling.
  authorised: authorized = false,
  preparedReturnHref = null,
}: CaseOverviewProps) {
  // ONE derivation for all four states, so no branch can quietly ship without a
  // way out of it — which is exactly how "All done" ended up a dead end.
  const step = caseNextStep({
    outstandingCount: outstanding.length,
    proposalCount,
    authorised: authorized,
    preparedReturnHref,
  });
  const href = nextStepHref(step, leadId);

  const { title, body, action } = copyFor(step);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm text-muted-foreground">
        {body.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </CardContent>
      {/*
       * The route onward, whatever the state. Rendered only when there is
       * somewhere real to go: `awaiting_categorisation` has no next step, and an
       * authorised case has none while PAPER_POST_FLOW_ENABLED is dark — a
       * button into a 404 is worse than no button.
       */}
      {href && action && (
        <CardFooter>
          <Button render={<Link href={href} />}>{action}</Button>
        </CardFooter>
      )}
    </Card>
  );
}

/**
 * Copy per state. A `Record` on the step kind, so a new state cannot ship
 * without someone writing what the customer is told.
 */
function copyFor(step: CaseNextStep): {
  title: string;
  body: readonly string[];
  action: string | null;
} {
  switch (step.kind) {
    case "awaiting_categorisation":
      return {
        title: "We're still reading your statements",
        body: [
          "We haven't categorised any transactions yet, so there's nothing for you to answer right now.",
          "We'll let you know as soon as we have questions for you.",
        ],
        action: null,
      };
    case "answer_questions":
      return {
        title: `${step.outstandingCount} question${step.outstandingCount === 1 ? "" : "s"} waiting for you`,
        body: [
          "We found a few transactions we need your help with before we can finish your return.",
        ],
        action: "Answer them now",
      };
    case "check_and_authorise":
      // Was "All done" with no link — true but useless, since the figure they
      // are waiting for sits one click away behind the question runner.
      return {
        title: "Your figure is ready to check",
        body: [
          "You've answered every question we had about your transactions.",
          "Have a look at what we've worked out, and tell us it's right.",
        ],
        action: "Check my figure",
      };
    case "authorised":
      return {
        title: "You've approved your figure",
        body: step.preparedReturnHref
          ? [
              "Thanks. That's everything we needed from you.",
              "Your return is ready to look over, print and post.",
            ]
          : [
              "Thanks. That's everything we needed from you.",
              "We're preparing your return and will be in touch.",
            ],
        action: step.preparedReturnHref ? "See my return" : null,
      };
  }
}
