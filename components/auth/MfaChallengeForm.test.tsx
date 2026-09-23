// @vitest-environment jsdom

/**
 * The challenge form's three outcomes: verified, wrong code, and no factor to
 * challenge against.
 *
 * The third is the one worth having. Supabase returns no recovery codes, so a
 * customer whose factor has gone must be TOLD to contact us — left on a form
 * that cannot succeed, they retype codes until they conclude they have lost
 * their refund.
 *
 * NB: this repo has no `@testing-library/jest-dom` or
 * `@testing-library/user-event`, so interaction is fireEvent + act and
 * assertions are plain truthiness.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MfaChallengeForm } from "./MfaChallengeForm";

const state = vi.hoisted(() => ({
  totp: [{ id: "factor-1" }] as { id: string }[],
  verifyError: null as { message: string } | null,
  replacedWith: null as string | null,
  challengeArgs: null as { factorId: string; code: string } | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: (path: string) => {
      state.replacedWith = path;
    },
    refresh: () => {},
  }),
}));

vi.mock("@/lib/supabase/auth-browser", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      mfa: {
        listFactors: async () => ({ data: { totp: state.totp }, error: null }),
        challengeAndVerify: async (args: {
          factorId: string;
          code: string;
        }) => {
          state.challengeArgs = args;
          return { data: null, error: state.verifyError };
        },
      },
    },
  }),
}));

vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));

beforeEach(() => {
  state.totp = [{ id: "factor-1" }];
  state.verifyError = null;
  state.replacedWith = null;
  state.challengeArgs = null;
});

afterEach(cleanup);

async function submitCode(value: string) {
  fireEvent.change(screen.getByLabelText(/code/i), { target: { value } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /verify/i }));
  });
}

describe("MfaChallengeForm", () => {
  it("verifies the code against the enrolled factor and lands on the dashboard", async () => {
    render(<MfaChallengeForm url="https://p.supabase.co" anonKey="anon" />);
    await submitCode("123456");

    await waitFor(() => {
      expect(state.challengeArgs).toEqual({
        factorId: "factor-1",
        code: "123456",
      });
    });
    expect(state.replacedWith).toBe("/dashboard");
  });

  // A stray space around a pasted code must not read as a wrong code.
  it("trims the code before verifying", async () => {
    render(<MfaChallengeForm url="https://p.supabase.co" anonKey="anon" />);
    await submitCode(" 123456 ");

    await waitFor(() => {
      expect(state.challengeArgs?.code).toBe("123456");
    });
  });

  it("keeps the customer on the form and explains a wrong code", async () => {
    state.verifyError = { message: "Invalid TOTP code entered" };
    render(<MfaChallengeForm url="https://p.supabase.co" anonKey="anon" />);
    await submitCode("000000");

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/didn't match/i);
    });
    expect(state.replacedWith).toBeNull();
  });

  it("points a customer with no factor at support rather than looping", async () => {
    state.totp = [];
    render(<MfaChallengeForm url="https://p.supabase.co" anonKey="anon" />);
    await submitCode("123456");

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/get in touch/i);
    });
    // Never call verify when there is nothing to verify against.
    expect(state.challengeArgs).toBeNull();
  });

  it("offers a support route that can actually be taken", () => {
    // ⛔ THE ASSERTION ABOVE PASSED FOR TWO MONTHS WHILE THERE WAS NOTHING TO
    // PRESS. It only checked that the words "get in touch" appeared in an alert.
    // This is a true lockout screen: Supabase issues no recovery codes, so an
    // admin must clear the factor, and the customer cannot reach their claim at
    // all until someone does.
    //
    // Rendered unconditionally, NOT behind the error: a customer whose
    // authenticator is gone never submits a code, so they never see that alert.
    render(<MfaChallengeForm url="https://p.supabase.co" anonKey="anon" />);

    const link = screen.getByRole("link", { name: /get in touch/i });
    expect(link.getAttribute("href")).toBe("/contact");
  });
});
