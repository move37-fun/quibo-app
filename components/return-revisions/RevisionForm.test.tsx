// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { demoSnapshot } from "@/app/dev/return-preview/fixture";
import { RevisionForm, type RevisionFormProps } from "./RevisionForm";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  refresh.mockReset();
});
const props: RevisionFormProps = {
  ownership: { kind: "token", token: "private" },
  draft: {
    id: "draft",
    purchaseId: "purchase",
    leadId: "lead",
    predecessorId: null,
    filingStatus: "not_filed",
    guidanceAcknowledged: false,
    profileId: null,
    createdAt: "2026-10-09",
    status: "draft",
  },
  candidate: {
    snapshot: { ...demoSnapshot, overpaidPence: 200000 },
    digest: "a".repeat(64),
    sourceVersion: 0,
    flags: [],
  },
  previousRefundPence: 100000,
  questionsHref: "/questions?revision=draft",
  formHref: "/return",
};
it("requires four fresh confirmations and never mounts payment controls", () => {
  render(<RevisionForm {...props} />);
  expect(screen.getAllByRole("checkbox")).toHaveLength(4);
  expect(
    screen
      .getAllByRole("checkbox")
      .every((box) => box.getAttribute("aria-checked") === "false"),
  ).toBe(true);
  expect(screen.getByText("£2,000.00")).toBeTruthy();
  expect(screen.getByText(/Previous confirmed refund: £1,000.00/)).toBeTruthy();
  expect(
    (
      screen.getByRole("button", {
        name: "Confirm and open revised filing table",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(screen.queryByText("Enter your card details")).toBeNull();
  expect(screen.queryByRole("button", { name: /Pay £99/ })).toBeNull();
  expect(
    screen.getByRole("link", { name: "View original filing table" }),
  ).toBeTruthy();
});
it("clears consent and reloads the candidate after a stale publication", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
    String(url).includes("return-declaration")
      ? new Response(
          JSON.stringify({
            ok: true,
            id: "decl",
            figureDigest: props.candidate.digest,
          }),
        )
      : new Response(JSON.stringify({ error: "figure_changed" }), {
          status: 409,
        }),
  );
  render(<RevisionForm {...props} />);
  for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
  fireEvent.click(
    screen.getByRole("button", {
      name: "Confirm and open revised filing table",
    }),
  );
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(
    screen
      .getAllByRole("checkbox")
      .every((box) => box.getAttribute("aria-checked") === "false"),
  ).toBe(true);
});
