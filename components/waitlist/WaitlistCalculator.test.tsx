// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WaitlistCalculator } from "./WaitlistCalculator";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("waitlist calculator", () => {
  it("asks the existing monthly after-CIS question, then shows a range and caveat", async () => {
    render(<WaitlistCalculator />);
    const pay = screen.getByLabelText(
      "What's your average monthly pay?",
    ) as HTMLInputElement;
    expect(pay.getAttribute("data-slot")).toBe("form-control");
    expect(
      screen
        .getByRole("button", { name: /see my estimate/i })
        .getAttribute("data-slot"),
    ).toBe("button");
    expect(
      screen.getByText(/lands in your bank, after CIS comes off/i),
    ).toBeTruthy();
    fireEvent.change(pay, { target: { value: "3,000" } });
    fireEvent.click(screen.getByRole("button", { name: /see my estimate/i }));
    await screen.findByRole("button", { name: /join the waitlist/i });
    expect(screen.getByText(/estimate.*confirm before you file/i)).toBeTruthy();
    expect(screen.getByText(/£[\d,]+\s*[–-]\s*£[\d,]+/)).toBeTruthy();
  });

  it("collects identity and sends only to the private waitlist endpoint", async () => {
    const fetchMock = vi.fn(async (_input: unknown, _init?: unknown) => ({
      ok: true,
      json: async () => ({ ok: true }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    render(<WaitlistCalculator />);
    fireEvent.change(
      screen.getByLabelText("What's your average monthly pay?"),
      { target: { value: "3,000" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /see my estimate/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /join the waitlist/i }),
    );
    for (const label of ["Full name", "Phone number", "Email address"])
      expect(screen.getByLabelText(label).getAttribute("data-slot")).toBe(
        "form-control",
      );
    expect(
      screen.getByText(/50% off the launch price once pricing is announced/i),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "Sam Smith" },
    });
    fireEvent.change(screen.getByLabelText("Phone number"), {
      target: { value: "07412 345678" },
    });
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "sam@example.com" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /save my place/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/waitlist");
    const submitted = JSON.parse(
      String((fetchMock.mock.calls[0][1] as { body: string }).body),
    );
    expect(submitted.consent).toBe(true);
    expect(
      screen.getByText(
        /we'll send your private link by WhatsApp when Quibo is ready/i,
      ),
    ).toBeTruthy();
    expect(window.location.pathname).not.toMatch(/upload|estimate/);
  });

  it("lets a visitor refine with the existing optional questions and includes the figures in capture", async () => {
    const fetchMock = vi.fn(async (_input: unknown, _init?: unknown) => ({
      ok: true,
    }));
    vi.stubGlobal("fetch", fetchMock);
    render(<WaitlistCalculator />);
    fireEvent.change(
      screen.getByLabelText("What's your average monthly pay?"),
      { target: { value: "3,000" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /see my estimate/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /edit my numbers/i }),
    );
    expect(screen.getByLabelText("CIS tax already deducted")).toBeTruthy();
    expect(
      screen.getByLabelText("Materials shown on your CIS statements"),
    ).toBeTruthy();
    expect(screen.getByLabelText("Your yearly expenses")).toBeTruthy();
    expect(screen.getByLabelText(/Assets bought this year/)).toBeTruthy();
    expect(screen.getByLabelText(/Assets sold this year/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("CIS tax already deducted"), {
      target: { value: "8,400" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /update my estimate/i }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /join the waitlist/i }),
    );
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "Sam Smith" },
    });
    fireEvent.change(screen.getByLabelText("Phone number"), {
      target: { value: "07412 345678" },
    });
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "sam@example.com" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /save my place/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(
      String((fetchMock.mock.calls[0][1] as { body: string }).body),
    );
    expect(sent.estimateInputs).toMatchObject({ cis: 8400 });
  });
});
