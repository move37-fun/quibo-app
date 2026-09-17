import { describe, expect, it } from "vitest";
import type { Answer } from "@/lib/live-questions/types";
import { workUsePercentFromAnswer } from "./work-use";

describe("workUsePercentFromAnswer", () => {
  // ⚠️ ASYMMETRIC SPLIT ON PURPOSE. A 50/50 apportionment is invariant under
  // inversion, so it cannot tell a correct implementation from an inverted
  // one — see Task 5's ten 50%-only tests, which this brief flags as the
  // reason to insist on 30/70 here instead.
  it("inverts an apportionment answer, since it stores PRIVATE use", () => {
    const answer: Answer = {
      questionId: "apportionment:ee mobile",
      kind: "apportionment",
      privateUsePercent: 30,
    };
    // 30% private => 70% work, never 30.
    expect(workUsePercentFromAnswer(answer, 10_000)).toBe(70);
  });

  it("does NOT invert a group_work_amount, which is already a work figure", () => {
    // £30 of a £100 group is 30% work — an asymmetric split so an accidental
    // inversion (which would also read 30, or read 70 instead) is caught
    // rather than passing by luck on a 50/50 figure.
    const answer: Answer = {
      questionId: "group_work_amount:screwfix",
      kind: "group_work_amount",
      merchantKey: "screwfix",
      workPence: 3_000,
    };
    expect(workUsePercentFromAnswer(answer, 10_000)).toBe(30);
  });

  it("gives a confirmed group full work use, until narrowed by a later answer", () => {
    const answer: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    };
    expect(workUsePercentFromAnswer(answer, 10_000)).toBe(100);
  });

  it("gives a declined group zero work use", () => {
    const answer: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: false,
      category: "materials",
    };
    expect(workUsePercentFromAnswer(answer, 10_000)).toBe(0);
  });

  it("gives a rescued deny_list_correction full work use", () => {
    const answer: Answer = {
      questionId: "deny_list_correction:dvla",
      kind: "deny_list_correction",
      category: "motor_and_fuel",
    };
    expect(workUsePercentFromAnswer(answer, 10_000)).toBe(100);
  });

  it("gives an agreed (uncorrected) deny_list_correction zero work use", () => {
    const answer: Answer = {
      questionId: "deny_list_correction:dvla",
      kind: "deny_list_correction",
      category: null,
    };
    expect(workUsePercentFromAnswer(answer, 10_000)).toBe(0);
  });
});
