// @vitest-environment jsdom

/**
 * `CisStepBody` mounts `ParseProgressList`, which fetches `/api/upload/parse-status`
 * on mount (see ParseProgressList.test.tsx). Stub `fetch` so that request resolves
 * quietly rather than rejecting into an unhandled promise on every render here.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CisStepBody } from "./CisStepBody";

vi.mock("@/components/upload/ParseProgressList", () => ({
  ParseProgressList: ({
    token,
    presentation,
    nextHref,
  }: {
    token: string;
    presentation: string;
    nextHref?: string | null;
  }) => (
    <fieldset
      aria-label="Document upload"
      data-token={token}
      data-presentation={presentation}
      data-next={nextHref ?? ""}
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
  nextHref: "/upload/tok/questions",
};

describe("CisStepBody", () => {
  it("shows the £99 explainer only when supplied for a valid private case", () => {
    const offerVideo = {
      kind: "local" as const,
      src: "/videos/quibo-99-explainer-v3.mp4",
      poster: "/videos/quibo-99-explainer-v3-poster.jpg",
    };
    const { rerender } = render(
      <CisStepBody {...base} offerVideo={offerVideo} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "£99 offer explainer video" }),
    );
    expect(
      screen.getByLabelText("£99 offer explainer video").getAttribute("src"),
    ).toBe(offerVideo.src);
    rerender(
      <CisStepBody {...base} offerVideo={offerVideo} status="expired" />,
    );
    expect(screen.queryByLabelText("£99 offer explainer video")).toBeNull();
  });
  it("renders one consolidated upload card", () => {
    render(<CisStepBody {...base} />);
    expect(screen.getByRole("group", { name: "Document upload" })).toBeTruthy();
  });

  it("passes the token and Questions destination to the document manager", () => {
    render(<CisStepBody {...base} statementBatchReceived />);
    const card = screen.getByRole("group", { name: "Document upload" });
    expect(card.getAttribute("data-token")).toBe("tok");
    expect(card.getAttribute("data-presentation")).toBe("documents");
    expect(card.getAttribute("data-next")).toBe("/upload/tok/questions");
  });

  it("does not render a second completion action outside the card", () => {
    render(<CisStepBody {...base} statementBatchReceived />);
    expect(
      screen.queryByRole("link", { name: /everything i've got/i }),
    ).toBeNull();
  });

  /**
   * ⛔ THE REGRESSION THIS PINS IS A RESURRECTED SKIP CONTROL. The old
   * `CisSkipButton` mount sat inside a `stepped &&` branch that could never
   * render, so no test caught that it had become dead. There is one layout
   * now, so there is one place for such a control to come back.
   */
  it("offers no CIS skip control", () => {
    render(<CisStepBody {...base} />);
    expect(screen.queryByRole("button", { name: /no CIS statements/i })).toBe(
      null,
    );
  });

  /**
   * ⛔ THE UN-STEPPED WORLD GETS THE SAME CARD, WHICH IS THE WHOLE POINT OF
   * dropping `stepped` from this component. It used to render a CIS-only form
   * here and send the subbie to a separate bank page, so production could not
   * take bank or credit card statements on this screen at all. The mutant to
   * beat is a reintroduced branch keyed on any flag: with no `reviewHref` and
   * no `nextHref` — exactly what the flag-off index page passes — the card must
   * still be the thing on screen.
   */
  it("renders the consolidated card with no onward hrefs, as production passes", () => {
    render(
      <CisStepBody
        token="tok"
        status="valid"
        stations={null}
        nextHref={null}
      />,
    );
    expect(screen.getByRole("group", { name: "Document upload" })).toBeTruthy();
  });

  /**
   * A `used` token has spent the identity-bearing CIS submission, but bank and
   * CIS statements are both explicitly repeatable, so the card must still be
   * offered. Before consolidation this branch showed a "we've already got your
   * documents" panel INSTEAD of any upload control, which on the one page that
   * now carries all three families would have shut a returning subbie out of
   * sending a second bank account.
   */
  it("still offers the card for a token whose CIS submission is already used", () => {
    render(<CisStepBody {...base} status="used" />);
    expect(screen.getByRole("group", { name: "Document upload" })).toBeTruthy();
  });

  /** An expired link can accept nothing, so the card must not render at all. */
  it("withholds the card on an expired link", () => {
    render(<CisStepBody {...base} status="expired" />);
    expect(screen.queryByRole("group", { name: "Document upload" })).toBeNull();
    expect(screen.getByText(/link has expired/i)).toBeTruthy();
  });
});
