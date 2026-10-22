// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { SupportDialog } from "./SupportDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("opens a reusable support form and saves feedback with its step context", async () => {
  const fetch = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ ok: true }), { status: 201 }),
  );
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  render(<SupportDialog context="questions" />);
  await user.click(
    screen.getByRole("button", { name: "Need help? Contact support" }),
  );
  const dialog = await screen.findByRole("dialog", { name: "Contact support" });
  fireEvent.change(within(dialog).getByLabelText("Your name"), {
    target: { value: "Dave" },
  });
  fireEvent.change(within(dialog).getByLabelText("Email"), {
    target: { value: "dave@example.com" },
  });
  fireEvent.change(within(dialog).getByLabelText("Message"), {
    target: { value: "I cannot find my merchant." },
  });
  await user.click(within(dialog).getByRole("checkbox"));
  await user.click(
    within(dialog).getByRole("button", { name: "Send message" }),
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
    name: "Dave",
    email: "dave@example.com",
    consent: true,
    message: "Questions feedback\n\nI cannot find my merchant.",
  });
  expect(
    await within(dialog).findByText("Thanks. Message received"),
  ).toBeTruthy();
});

it("closes with Escape and returns focus to its trigger", async () => {
  const user = userEvent.setup();
  render(<SupportDialog context="paid-return" label="Contact support" />);
  const trigger = screen.getByRole("button", { name: "Contact support" });
  await user.click(trigger);
  await screen.findByRole("dialog");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
});
