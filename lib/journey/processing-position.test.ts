import { describe, expect, it } from "vitest";
import { positionWhileProcessing } from "./processing-position";

describe("positionWhileProcessing", () => {
  it("keeps all uploaded accounts in AI Review until every batch is processed", () => {
    expect(positionWhileProcessing("questions", "awaiting_processing")).toBe(
      "ai_review",
    );
    expect(positionWhileProcessing("form", "awaiting_processing")).toBe(
      "ai_review",
    );
    expect(positionWhileProcessing("questions", "unavailable")).toBe(
      "ai_review",
    );
  });

  it("opens Questions when the complete case is ready", () => {
    expect(positionWhileProcessing("questions", "ready")).toBe("questions");
    expect(positionWhileProcessing("form", "ready")).toBe("form");
    expect(positionWhileProcessing("ai_review", "awaiting_processing")).toBe(
      "ai_review",
    );
  });
});
