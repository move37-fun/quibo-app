import { describe, expect, it } from "vitest";
import { createInMemoryLiveQuestionStore } from "./store";

describe("the in-memory store", () => {
  it("returns only the latest answer per question", async () => {
    // Append-only storage means re-answering adds a row. Anything that reads
    // ALL rows would apply a superseded answer alongside the current one.
    const store = createInMemoryLiveQuestionStore();
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "materials",
      },
    });
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "tools_and_equipment",
      },
    });
    const answers = await store.listAnswers("lead-1");
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ category: "tools_and_equipment" });
  });

  it("keeps answers to different questions, and different leads, separate", async () => {
    const store = createInMemoryLiveQuestionStore();
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "materials",
      },
    });
    await store.saveAnswer({
      leadId: "lead-1",
      profileId: "p-1",
      taxYear: "2025/26",
      answer: {
        questionId: "cash_withdrawal:acme",
        kind: "cash_withdrawal",
        category: "materials",
        spentPence: 500,
      },
    });
    await store.saveAnswer({
      leadId: "lead-2",
      profileId: "p-2",
      taxYear: "2025/26",
      answer: {
        questionId: "place_unknown:acme",
        kind: "place_unknown",
        category: "tools_and_equipment",
      },
    });

    const lead1Answers = await store.listAnswers("lead-1");
    expect(lead1Answers).toHaveLength(2);

    const lead2Answers = await store.listAnswers("lead-2");
    expect(lead2Answers).toHaveLength(1);
  });

  it("returns an empty array for a lead with no answers", async () => {
    const store = createInMemoryLiveQuestionStore();
    expect(await store.listAnswers("lead-none")).toEqual([]);
  });

  it("returns null for a profile with no method lock", async () => {
    const store = createInMemoryLiveQuestionStore();
    expect(await store.getMethodLock("p-none")).toBeNull();
  });

  it("returns the FIRST-chosen method lock, not the latest", async () => {
    // The lock is the original choice; a subbie switching methods must not be
    // able to silently override it by writing a later row.
    const store = createInMemoryLiveQuestionStore();
    await store.saveMethodLock("p-1", {
      method: "mileage",
      chosenAt: "2025-06-01T00:00:00.000Z",
      firstTaxYear: "2025/26",
    });
    await store.saveMethodLock("p-1", {
      method: "actuals",
      chosenAt: "2026-06-01T00:00:00.000Z",
      firstTaxYear: "2026/27",
    });

    const lock = await store.getMethodLock("p-1");
    expect(lock).toMatchObject({ method: "mileage", firstTaxYear: "2025/26" });
  });
});
