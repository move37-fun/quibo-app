// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FailedDocumentReplacement } from "./FailedDocumentReplacement";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("opens a picker for this file and silently retries its selected replacement once", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({ ok: true });
  vi.stubGlobal("fetch", fetch);
  const changed = vi.fn();
  render(
    <FailedDocumentReplacement
      name="march.pdf"
      failureKind="processing"
      reason="Our automated reading returned a response we could not use."
      fileRef="ref"
      ownership={{ kind: "token", token: "tok" }}
      onReplaced={changed}
    />,
  );
  expect(screen.getByRole("alert").textContent).toBe(
    "We received march.pdf, but could not finish checking it. Our automated reading returned a response we could not use.",
  );
  const input = screen.getByLabelText(
    "Choose a replacement for march.pdf",
  ) as HTMLInputElement;
  const click = vi.spyOn(input, "click");
  fireEvent.click(
    screen.getByRole("button", { name: "Upload march.pdf again" }),
  );
  expect(click).toHaveBeenCalledOnce();
  fireEvent.change(input, {
    target: {
      files: [new File(["%PDF-test"], "new.pdf", { type: "application/pdf" })],
    },
  });
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [, request] of fetch.mock.calls)
    expect(request.body.get("fileRef")).toBe("ref");
});
it("returns to its picker after two replacement transfer failures", async () => {
  const fetch = vi.fn().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetch);
  render(
    <FailedDocumentReplacement
      name="march.pdf"
      failureKind="missing"
      fileRef="ref"
      ownership={{ kind: "session", leadId: "case" }}
      onReplaced={vi.fn()}
    />,
  );
  expect(screen.getByRole("alert").textContent).toBe(
    "We could not receive march.pdf. Please upload it again.",
  );
  fireEvent.change(
    screen.getByLabelText("Choose a replacement for march.pdf"),
    {
      target: {
        files: [new File(["%PDF"], "new.pdf", { type: "application/pdf" })],
      },
    },
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("alert").textContent).toBe(
    "We could not upload the replacement for march.pdf. Please try again.",
  );
  expect(
    await screen.findByRole("button", { name: "Upload march.pdf again" }),
  ).toBeTruthy();
});

it("keeps the selected replacement while a sibling is still processing", async () => {
  vi.useFakeTimers();
  const changed = vi.fn();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ pending: true }),
    })
    .mockResolvedValueOnce({ ok: true });
  vi.stubGlobal("fetch", fetch);
  render(
    <FailedDocumentReplacement
      name="march.pdf"
      failureKind="processing"
      fileRef="ref"
      ownership={{ kind: "token", token: "tok" }}
      onReplaced={changed}
    />,
  );
  await act(async () =>
    fireEvent.change(
      screen.getByLabelText("Choose a replacement for march.pdf"),
      {
        target: {
          files: [new File(["%PDF"], "new.pdf", { type: "application/pdf" })],
        },
      },
    ),
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(4000));
  expect(changed).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});
