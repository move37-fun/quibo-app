// @vitest-environment jsdom

/**
 * `CisStepBody` mounts `ParseProgressList`, which fetches `/api/upload/parse-status`
 * on mount (see ParseProgressList.test.tsx). Stub `fetch` so that request resolves
 * quietly rather than rejecting into an unhandled promise on every render here.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CisStepBody } from "./CisStepBody";

vi.mock("@/components/bank-statements/StatementUploadForm", () => ({
  StatementUploadForm: ({ nextHref }: { nextHref?: string }) => (
    <div data-testid="statement-form" data-next={nextHref ?? ""} />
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
  it("offers the skip control while we hold no CIS statements", () => {
    render(<CisStepBody {...base} cisDocumentsReceived={false} />);
    expect(
      screen.getByRole("button", { name: /no CIS statements/i }),
    ).toBeTruthy();
  });

  it("withholds it once statements have arrived", () => {
    // The subbie has sent them. Offering to say they have none is a control
    // that contradicts what we are holding, and pressing it would record a
    // skip against a case whose statements are already in hand.
    render(<CisStepBody {...base} cisDocumentsReceived={true} />);
    expect(
      screen.queryByRole("button", { name: /no CIS statements/i }),
    ).toBeNull();
  });

  it("offers the explicit completion action once statements have arrived", () => {
    render(
      <CisStepBody
        {...base}
        cisDocumentsReceived={true}
        statementBatchReceived
      />,
    );
    expect(
      screen.getByRole("link", { name: /everything i've got/i }),
    ).toBeTruthy();
  });
});
