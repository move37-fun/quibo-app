// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WaitlistCapture } from "./WaitlistCapture";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("identifies an invalid phone before posting the waitlist form", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(
    <WaitlistCapture monthlyPay={3000} onBack={vi.fn()} onDone={vi.fn()} />,
  );
  fireEvent.change(screen.getByLabelText("Full name"), {
    target: { value: "Alex Builder" },
  });
  fireEvent.change(screen.getByLabelText("Phone number"), {
    target: { value: "not a number" },
  });
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "alex@example.com" },
  });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /save my place/i }));
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /valid phone number/i,
  );
  expect(fetchMock).not.toHaveBeenCalled();
});
