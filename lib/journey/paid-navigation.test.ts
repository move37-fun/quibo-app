import { expect, it } from "vitest";
import { paidStepRedirect } from "./paid-navigation";

it.each(["", "/documents", "/questions", "/bank", "/cis", "/review"])(
  "keeps a paid private case out of editable route %s",
  (step) => {
    expect(
      paidStepRedirect(
        { kind: "token", token: "own" },
        new URL(`https://quibo.test/upload/own${step}`),
      ),
    ).toBe("/upload/own/return");
  },
);
it.each(["documents", "questions"])(
  "keeps a paid signed-in case out of %s",
  (step) => {
    expect(
      paidStepRedirect(
        { kind: "session", leadId: "lead" },
        new URL(`https://quibo.test/dashboard/${step}?case=lead`),
      ),
    ).toBe("/dashboard/return?case=lead");
  },
);
it("does not block other cases or unrelated links", () => {
  expect(
    paidStepRedirect(
      { kind: "token", token: "own" },
      new URL("https://quibo.test/upload/other/questions"),
    ),
  ).toBeNull();
  expect(
    paidStepRedirect(
      { kind: "session", leadId: "lead" },
      new URL("https://quibo.test/dashboard/questions?case=other"),
    ),
  ).toBeNull();
});
