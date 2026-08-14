import { describe, expect, it } from "vitest";
import { type CaseFacts, caseNextStep, nextStepHref } from "./next-step";

const facts = (over: Partial<CaseFacts> = {}): CaseFacts => ({
  outstandingCount: 0,
  proposalCount: 0,
  authorised: false,
  preparedReturnHref: "/dashboard/return?case=lead-1",
  ...over,
});

describe("caseNextStep", () => {
  it("has NO next step while nothing is categorised and nothing is outstanding", () => {
    // The one state with genuinely nowhere to go. Offering a link here would
    // send a customer to a page with no questions and no figure.
    expect(caseNextStep(facts()).kind).toBe("awaiting_categorisation");
  });

  it("sends a customer to answer outstanding questions", () => {
    const step = caseNextStep(facts({ outstandingCount: 3, proposalCount: 4 }));
    expect(step).toEqual({ kind: "answer_questions", outstandingCount: 3 });
  });

  // THE BREAK THIS MODULE EXISTS FOR. Before it, `CaseOverview`'s "All done"
  // branch rendered no link — while the estimate, the card form and the
  // authorise button all live behind /dashboard/questions. A customer who
  // answered their last question and reloaded could never reach their figure.
  it("sends an ALL-ANSWERED case to check and authorise, not to a dead end", () => {
    const step = caseNextStep(facts({ outstandingCount: 0, proposalCount: 4 }));
    expect(step.kind).toBe("check_and_authorise");
    expect(nextStepHref(step, "lead-1")).toBe(
      "/dashboard/questions?case=lead-1",
    );
  });

  it("distinguishes 'nothing categorised' from 'everything answered'", () => {
    // Both render zero questions. Collapsing them would tell a subbie their
    // return is complete before we have read a single statement.
    expect(caseNextStep(facts({ proposalCount: 0 })).kind).toBe(
      "awaiting_categorisation",
    );
    expect(caseNextStep(facts({ proposalCount: 1 })).kind).toBe(
      "check_and_authorise",
    );
  });

  // The second break: /dashboard/return used to be reachable only through
  // transient client state, so authorising and closing the tab lost it.
  it("sends an authorised case to its prepared return", () => {
    const step = caseNextStep(facts({ authorised: true, proposalCount: 4 }));
    expect(nextStepHref(step, "lead-1")).toBe("/dashboard/return?case=lead-1");
  });

  it("offers NO link to a prepared return while the paper-post flow is dark", () => {
    // Never a link into a route that 404s. The state is still `authorised`, so
    // the screen can say the figure is in rather than pretending nothing happened.
    const step = caseNextStep(
      facts({ authorised: true, preparedReturnHref: null }),
    );
    expect(step.kind).toBe("authorised");
    expect(nextStepHref(step, "lead-1")).toBeNull();
  });

  it("keeps pointing at the prepared return when questions RE-OPEN after authorising", () => {
    // A second-check flag routes claims back into the flow, so an authorised
    // case can legitimately regain outstanding questions. Sending them back to
    // answer those with no mention of the return they already have would hide
    // the thing they are actually waiting for.
    const step = caseNextStep(
      facts({ authorised: true, outstandingCount: 2, proposalCount: 4 }),
    );
    expect(step.kind).toBe("authorised");
  });

  it("encodes a lead id that would otherwise break the query string", () => {
    const step = caseNextStep(facts({ outstandingCount: 1, proposalCount: 1 }));
    expect(nextStepHref(step, "a&b=c")).toBe(
      "/dashboard/questions?case=a%26b%3Dc",
    );
  });
});
