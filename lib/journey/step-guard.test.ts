import { describe, expect, it } from "vitest";
import { JOURNEY_STATIONS, stepPathFor } from "./stations";
import { redirectTargetForStep } from "./step-guard";

describe("redirectTargetForStep", () => {
  it("always serves the consolidated Documents step", () => {
    for (const position of JOURNEY_STATIONS) {
      expect(redirectTargetForStep("documents", position, "tok")).toBeNull();
    }
  });

  it("serves the current step and any step behind the position", () => {
    expect(redirectTargetForStep("ai_review", "ai_review", "tok")).toBeNull();
    expect(redirectTargetForStep("documents", "questions", "tok")).toBeNull();
  });

  it("redirects a step ahead of the position to the actual step", () => {
    expect(redirectTargetForStep("questions", "documents", "tok")).toBe(
      "/upload/tok/documents",
    );
    expect(redirectTargetForStep("ai_review", "documents", "tok")).toBe(
      "/upload/tok/documents",
    );
  });

  it("never redirects a step to itself", () => {
    for (const here of JOURNEY_STATIONS) {
      const herePath = stepPathFor(here, "tok", {
        stepped: true,
        formReachable: true,
      });
      if (herePath === null) continue;
      for (const position of JOURNEY_STATIONS) {
        expect(redirectTargetForStep(here, position, "tok")).not.toBe(herePath);
      }
    }
  });
});
