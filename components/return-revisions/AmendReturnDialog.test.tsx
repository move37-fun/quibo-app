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
import { AmendReturnDialog } from "./AmendReturnDialog";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  push.mockReset();
});
const proof = { kind: "token" as const, token: "private" };
function open() {
  render(<AmendReturnDialog ownership={proof} />);
  fireEvent.click(screen.getByRole("button", { name: "Amend my answers" }));
}
it("starts unselected and requires explicit filed guidance acknowledgment", () => {
  open();
  expect(
    screen.getByText("Have you already filed this return with HMRC?"),
  ).toBeTruthy();
  expect(
    (
      screen.getByRole("button", {
        name: "Continue to revised return",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
  expect(
    screen
      .getByRole("link", { name: "Read HMRC amendment guidance" })
      .getAttribute("href"),
  ).toContain("/corrections");
  expect(
    (
      screen.getByRole("button", {
        name: "Continue with an amendment",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("checkbox"));
  expect(
    (
      screen.getByRole("button", {
        name: "Continue with an amendment",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
});
it("starts the No branch and follows the owned draft destination", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(
      JSON.stringify({
        revisionId: "draft",
        questionsHref: "/questions?revision=draft",
      }),
    ),
  );
  open();
  fireEvent.click(screen.getByRole("radio", { name: "No" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Continue to revised return" }),
  );
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith("/questions?revision=draft"),
  );
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
    ownership: proof,
    filingStatus: "not_filed",
    guidanceAcknowledged: false,
  });
});

it("offers support instead of retry advice for an unprovable original purchase", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ error: "purchase_unavailable" }, { status: 409 }),
  );
  open();
  fireEvent.click(screen.getByRole("radio", { name: "No" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Continue to revised return" }),
  );
  await waitFor(() =>
    expect(
      screen
        .getByRole("link", { name: "Contact Quibo support" })
        .getAttribute("href"),
    ).toBe("mailto:hello@quibo.co.uk"),
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "verify your original purchase",
  );
});
