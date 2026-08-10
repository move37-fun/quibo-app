import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
}

/**
 * The customer's case status. Three states, deliberately not two:
 *
 * 1. `proposalCount === 0` — nothing categorised yet ("still reading").
 * 2. `proposalCount > 0 && outstanding.length === 0` — every question that
 *    existed has been answered ("all done").
 * 3. `proposalCount > 0 && outstanding.length > 0` — some remain.
 *
 * State 1 and state 2 both render zero questions to answer, which is exactly
 * why they must use different copy — see `proposalCount`'s doc above.
 */
export function CaseOverview({
  leadId,
  proposalCount,
  outstanding,
}: CaseOverviewProps) {
  if (proposalCount === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>We&apos;re still reading your statements</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            We haven&apos;t categorised any transactions yet, so there&apos;s
            nothing for you to answer right now.
          </p>
          <p>We&apos;ll let you know as soon as we have questions for you.</p>
        </CardContent>
      </Card>
    );
  }

  if (outstanding.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>All done</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          <p>
            You&apos;ve answered every question we had about your transactions.
            Nothing outstanding right now.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {outstanding.length} question{outstanding.length === 1 ? "" : "s"}{" "}
          waiting for you
        </CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        <p>
          We found a few transactions we need your help with before we can
          finish your return.
        </p>
      </CardContent>
      {/*
       * THE ONLY route into the question runner. Without it /dashboard/questions
       * was reachable only by typing the URL — including the `?case=` param —
       * so the "N questions waiting for you" state was a dead end and CLAUDE.md's
       * claim that the runner is "reached from the customer dashboard" was false.
       */}
      <CardFooter>
        <Button render={<Link href={`/dashboard/questions?case=${leadId}`} />}>
          Answer them now
        </Button>
      </CardFooter>
    </Card>
  );
}
