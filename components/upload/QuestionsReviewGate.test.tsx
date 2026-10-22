// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QuestionsReviewGate } from "./QuestionsReviewGate";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const fetchMock = vi.fn();
beforeEach(() => {
  router.replace.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("stops repeat status reads after verification but rechecks a restored page", async () => {
  vi.useFakeTimers();
  fetchMock.mockResolvedValue(response(true));
  show();
  await act(async () => {});
  expect(fetchMock).toHaveBeenCalledTimes(1);

  await act(async () => vi.advanceTimersByTime(12_000));
  expect(fetchMock).toHaveBeenCalledTimes(1);

  act(() => window.dispatchEvent(new Event("pageshow")));
  await act(async () => {});
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
const show = () =>
  render(
    <QuestionsReviewGate
      ownership={{ kind: "token", token: "private-token" }}
      reviewHref="/upload/private-token/review"
    >
      <button type="button">Save answers</button>
    </QuestionsReviewGate>,
  );
const response = (reviewComplete: boolean) => ({
  ok: true,
  json: async () => ({ reviewComplete }),
});

it("redirects and disables a restored Questions page when review is unfinished", async () => {
  fetchMock.mockResolvedValue(response(true));
  show();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  fetchMock.mockResolvedValue(response(false));
  act(() => window.dispatchEvent(new Event("pageshow")));
  expect(
    screen.getByRole("button", { name: "Save answers" }).closest("[inert]"),
  ).toBeTruthy();
  expect(screen.queryByText("Return to AI review")).toBeNull();
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith("/upload/private-token/review"),
  );
});
it("disables Questions before entering the browser history cache", async () => {
  fetchMock.mockResolvedValue(response(true));
  show();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  act(() => window.dispatchEvent(new Event("pagehide")));
  expect(
    screen.getByRole("button", { name: "Save answers" }).closest("[inert]"),
  ).toBeTruthy();
  expect(screen.queryByText("Return to AI review")).toBeNull();
});
it("restores Questions only after fresh completion is proved", async () => {
  fetchMock.mockResolvedValue(response(true));
  show();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  act(() => window.dispatchEvent(new Event("pageshow")));
  expect(
    screen.getByRole("button", { name: "Save answers" }).closest("[inert]"),
  ).toBeTruthy();
  expect(screen.queryByText("Return to AI review")).toBeNull();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save answers" }).closest("[inert]"),
    ).toBeNull(),
  );
  expect(router.replace).not.toHaveBeenCalled();
});
it("fails closed on a failed status read", async () => {
  fetchMock.mockRejectedValue(new Error("offline"));
  show();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save answers" }).closest("[inert]"),
    ).toBeTruthy(),
  );
});

it("withholds cached Questions controls before the first fresh status response", async () => {
  let finish: ((value: ReturnType<typeof response>) => void) | undefined;
  fetchMock.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  show();
  expect(
    screen.getByRole("button", { name: "Save answers" }).closest("[inert]"),
  ).toBeTruthy();
  expect(screen.queryByText("Return to AI review")).toBeNull();
  await act(async () => {
    finish?.(response(true));
  });
  expect(
    screen.getByRole("button", { name: "Save answers" }).closest("[inert]"),
  ).toBeNull();
});

it("keeps Questions visible beneath a refresh overlay while checking", async () => {
  fetchMock.mockReturnValue(new Promise(() => {}));
  const { container } = show();
  expect(screen.getByRole("button", { name: "Save answers" })).toBeTruthy();
  expect(container.querySelector("[hidden]")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain(
    "Checking your documents",
  );
  expect(screen.queryByText("Return to AI review")).toBeNull();
});
