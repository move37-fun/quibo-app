import { describe, expect, it } from "vitest";
import { JOURNEY_STATIONS, stepPathFor } from "./stations";
import { redirectTargetForStep } from "./step-guard";

describe("redirectTargetForStep", () => {
  it("serves a step the subbie is standing on", () => {
    expect(
      redirectTargetForStep("bank_documents", "bank_documents", "tok"),
    ).toBeNull();
  });

  it("serves a step BEHIND the position, because going back is legitimate", () => {
    expect(
      redirectTargetForStep("cis_documents", "questions", "tok"),
    ).toBeNull();
    expect(
      redirectTargetForStep("bank_documents", "ai_review", "tok"),
    ).toBeNull();
  });

  it("redirects a step AHEAD of the position to the actual step", () => {
    expect(redirectTargetForStep("questions", "bank_documents", "tok")).toBe(
      "/upload/tok/bank",
    );
    expect(redirectTargetForStep("ai_review", "cis_documents", "tok")).toBe(
      "/upload/tok/cis",
    );
  });

  it("serves rather than redirects when the position has no page of its own", () => {
    // `form` is Stage 4's route. Redirecting to nowhere would be a 404 for a
    // subbie whose case is further along than any page we have built.
    //
    // ⚠️ THIS CASE DOES NOT REACH THE NULL-PATH BRANCH, and an earlier comment
    // here claimed it did. `form` is the LAST station, so it is never ahead of
    // anything: this returns null at the behind-is-served check, before
    // `stepPathFor` is ever consulted. The branch is unreachable by
    // construction rather than merely untested (the only other pathless
    // station, `estimate`, is never returned by `positionFromArtifacts`), and
    // the module doc now proves that. The case is kept because the OUTCOME it
    // asserts is the one that matters to a subbie.
    expect(redirectTargetForStep("questions", "form", "tok")).toBeNull();
  });

  it("never redirects a step to itself, at any position", () => {
    for (const here of JOURNEY_STATIONS) {
      const herePath = stepPathFor(here, "tok", {
        stepped: true,
        formReachable: true,
      });
      // `estimate` and `form` have no page of their own, so `herePath` is
      // null — and null is also what a served (non-redirected) request
      // returns. Asserting `target !== herePath` for those stations would
      // fail on every served case for the wrong reason (both sides null),
      // not because anything redirected into a nonexistent page.
      if (herePath === null) continue;
      for (const position of JOURNEY_STATIONS) {
        const target = redirectTargetForStep(here, position, "tok");
        expect(target).not.toBe(herePath);
      }
    }
  });

  /**
   * ⛔ THE TRAP, PINNED DIRECTLY. A redirect target is always `position` itself
   * (never a hardcoded later station), so the only way this guard can ever
   * send someone to `/questions` is when the actual position genuinely is
   * `questions` or later. A request for an earlier station than `questions`
   * while the position has already reached it must be SERVED, never bounced
   * forward into a page whose own gates (the taxonomy sign-off, or nothing yet
   * derived to ask) might 404 it.
   */
  it("never redirects a station behind questions forward into /questions", () => {
    for (const here of JOURNEY_STATIONS) {
      const hereIndex = JOURNEY_STATIONS.indexOf(here);
      const questionsIndex = JOURNEY_STATIONS.indexOf("questions");
      if (hereIndex >= questionsIndex) continue;
      const target = redirectTargetForStep(here, "questions", "tok");
      expect(target).toBeNull();
    }
  });

  /**
   * FIX 1, 15 Sep 2026. `bank_documents` is always servable, whatever the
   * position: its input is the subbie's own files, exactly like
   * `cis_documents`'s, so a subbie with nothing to send yet must still be able
   * to reach the next document station. Before this fix a subbie standing on
   * the CIS step bounced straight back from it — the page's own Next button,
   * the skip button, and the rail's own "Bank documents" link all redirected
   * to the page they were already on.
   */
  it("always serves bank_documents, whatever the position", () => {
    for (const position of JOURNEY_STATIONS) {
      expect(
        redirectTargetForStep("bank_documents", position, "tok"),
      ).toBeNull();
    }
  });
});
