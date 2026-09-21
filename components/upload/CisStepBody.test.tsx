// @vitest-environment jsdom

/**
 * `CisStepBody` mounts `ParseProgressList`, which fetches `/api/upload/parse-status`
 * on mount (see ParseProgressList.test.tsx). Stub `fetch` so that request resolves
 * quietly rather than rejecting into an unhandled promise on every render here.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CisStepBody } from "./CisStepBody";

vi.mock("@/components/upload/DocumentUploadCard", () => ({
  DocumentUploadCard: ({
    bankStatementsReceived,
  }: {
    bankStatementsReceived: boolean;
  }) => (
    <fieldset
      aria-label="Document upload"
      data-bank-received={String(bankStatementsReceived)}
    />
  ),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      ok: true,
      progress: {
        files: [],
        read: 0,
        total: 0,
        spendLines: 0,
        merchants: 0,
        categorised: "pending",
        restarted: false,
      },
    }),
  } as Response);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(cleanup);

const base = {
  token: "tok",
  status: "valid" as const,
  stations: null,
  stepped: true,
  reviewHref: "/upload/tok/review",
};

describe("CisStepBody", () => {
  it("renders one consolidated upload card", () => {
    render(<CisStepBody {...base} />);
    expect(screen.getByRole("group", { name: "Document upload" })).toBeTruthy();
  });

  it("passes statement state into the consolidated card", () => {
    render(<CisStepBody {...base} statementBatchReceived />);
    const card = screen.getByRole("group", { name: "Document upload" });
    expect(card.getAttribute("data-bank-received")).toBe("true");
  });

  it("does not render a second completion action outside the card", () => {
    render(<CisStepBody {...base} statementBatchReceived />);
    expect(
      screen.queryByRole("link", { name: /everything i've got/i }),
    ).toBeNull();
  });

  /**
   * ⛔ THE REGRESSION THIS PINS IS A RESURRECTED SKIP CONTROL, ON EITHER
   * BRANCH. The old `CisSkipButton` mount sat inside the NON-stepped return
   * behind `stepped &&`, so it could never render and no test caught that it
   * had become dead — which is also why this asserts both branches rather than
   * only the one staging runs.
   */
  it.each([true, false])(
    "offers no CIS skip control (stepped: %s)",
    (stepped) => {
      render(<CisStepBody {...base} stepped={stepped} />);
      expect(screen.queryByRole("button", { name: /no CIS statements/i })).toBe(
        null,
      );
    },
  );
});
