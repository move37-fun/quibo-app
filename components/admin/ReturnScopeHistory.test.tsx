// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ReturnScopeHistory } from "./ReturnScopeHistory";

afterEach(cleanup);
it("shows reversals as distinct timestamped records with the wording that was shown", () => {
  render(
    <ReturnScopeHistory
      records={["yes", "no", "yes"].map((answer, index) => ({
        id: String(index),
        seq: 3 - index,
        answer: answer as "yes" | "no",
        submittedAt: `2026-10-21T12:00:0${3 - index}Z`,
        leadId: "synthetic",
        authorizationId: "original",
        taxYear: "2025/26",
        prompt: "Recorded question",
        description: "Recorded description",
        questionVersion: "1",
      }))}
    />,
  );
  expect(
    screen
      .getAllByRole("listitem")
      .map((item) => item.textContent?.startsWith("Yes")),
  ).toEqual([true, false, true]);
  expect(screen.getAllByText("Recorded question")).toHaveLength(3);
  expect(document.querySelectorAll("time[datetime]")).toHaveLength(3);
});
