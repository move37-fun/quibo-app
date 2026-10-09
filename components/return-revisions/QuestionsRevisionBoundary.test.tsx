// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useRevisionContext } from "./RevisionContext";

vi.mock("@/config/return-revisions", () => ({
  RETURN_REVISIONS_ENABLED: true,
}));
vi.mock("@/lib/return-revisions/ownership", () => ({
  resolveRevisionOwnership: async () => ({
    leadId: "lead",
    taxYear: "2025/26",
  }),
}));
vi.mock("@/lib/return-revisions/edit-guard", () => ({
  authorizeRevisionEdit: async () =>
    ({
      kind: "draft",
      draftId: "draft-a",
    }) satisfies import("@/lib/return-revisions/edit-guard").RevisionEditResult,
}));
vi.mock("@/components/return-revisions/AmendReturnDialog", () => ({
  AmendReturnDialog: () => null,
}));

import { revisionQuestionsPage } from "./QuestionsRevisionBoundary";

afterEach(cleanup);
function Consumer() {
  return <output>{JSON.stringify(useRevisionContext())}</output>;
}
it("forwards the real guard draftId to every nested request consumer", async () => {
  render(
    await revisionQuestionsPage(
      { kind: "token", token: "private" },
      "draft-a",
      async () => <Consumer />,
    ),
  );
  expect(screen.getByRole("status").textContent).toBe(
    JSON.stringify({ revisionId: "draft-a", editable: true }),
  );
});
