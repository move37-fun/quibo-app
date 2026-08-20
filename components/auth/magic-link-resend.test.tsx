// @vitest-environment jsdom

/**
 * The property under test is that NEITHER magic-link card is a dead end.
 *
 * Both forms end in a "Check your email" card. Until this affordance existed the
 * only route forward when the email did not arrive — and we know Outlook junks
 * it — was to reload the page and retype the address, which nothing on screen
 * suggested was even allowed. That matters more here than it would elsewhere:
 * this is the only door into an account, and the first campaign lost 29 of 30
 * leads after the click.
 *
 * Covered across BOTH forms rather than in either component's own file, because
 * the two halves that can silently break are shared: the cooldown must not
 * invite GoTrue's per-address refusal, and a failed resend must not throw away
 * the address the person already typed. Each form keeps its own copy, so the
 * assertions on wording are per-form.
 *
 * `shouldCreateUser` is asserted on the RESEND call as well as the first send.
 * SignupForm.test.tsx pins it for the initial send; a resend that dropped or
 * defaulted the option would turn the staff sign-in door into an
 * account-creation endpoint on the second press only, which is precisely the
 * kind of regression that survives a review of the first one.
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
import { LoginForm } from "@/components/admin/LoginForm";
import { RESEND_COOLDOWN_SECONDS } from "@/lib/auth/use-resend-cooldown";
import { SignupForm } from "./SignupForm";

const mocks = vi.hoisted(() => ({
  signInWithOtp: vi.fn(),
}));

vi.mock("@/lib/supabase/auth-browser", () => ({
  createAuthBrowserClient: () => ({
    auth: { signInWithOtp: mocks.signInWithOtp },
  }),
}));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  mocks.signInWithOtp.mockReset().mockResolvedValue({ error: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Fills the address and submits, leaving the form on its sent card. */
async function sendFrom(label: RegExp, email = "subbie@example.com") {
  fireEvent.change(screen.getByLabelText(/email/i), {
    target: { value: email },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: label }));
  });
}

/** Runs the cooldown out, so the resend button becomes pressable. */
async function elapseCooldown() {
  await act(async () => {
    vi.advanceTimersByTime(RESEND_COOLDOWN_SECONDS * 1000);
  });
}

function resendButton() {
  return screen.getByRole("button", { name: /send it again/i });
}

const signIn = () =>
  render(
    <LoginForm url="https://p.supabase.co" anonKey="anon" accountsEnabled />,
  );
const signUp = () =>
  render(<SignupForm url="https://p.supabase.co" anonKey="anon" />);

const SURFACES = [
  { name: "sign-in", mount: signIn, submit: /email me a sign-in link/i },
  { name: "sign-up", mount: signUp, submit: /create my account/i },
] as const;

describe.each(SURFACES)("$name card — the resend affordance", (surface) => {
  it("offers a resend, held shut while GoTrue would refuse it", async () => {
    surface.mount();
    await sendFrom(surface.submit);

    // Disabled from the first send, not from the first press: the initial email
    // starts GoTrue's per-address cooldown, so an immediately pressable button
    // would only invite an error.
    const button = resendButton();
    expect(button.hasAttribute("disabled")).toBe(true);
    // Names the wait rather than asserting the literal 60: `shouldAdvanceTime`
    // lets real elapsed time tick the countdown, so a slow run could legitimately
    // render 59s. What must hold is that the button says how long, not that it
    // sits there dead with no explanation.
    expect(button.textContent).toMatch(/in \d+s/);
    expect(mocks.signInWithOtp).toHaveBeenCalledTimes(1);
  });

  it("becomes pressable once the cooldown has run out", async () => {
    surface.mount();
    await sendFrom(surface.submit);
    // Asserted before AND after, so a cooldown that never engaged at all could
    // not satisfy this on the strength of the second half alone.
    expect(resendButton().hasAttribute("disabled")).toBe(true);

    await elapseCooldown();

    expect(resendButton().hasAttribute("disabled")).toBe(false);
  });

  it("resends to the address already on the card, so nothing is retyped", async () => {
    surface.mount();
    await sendFrom(surface.submit, "  subbie@example.com  ");
    await elapseCooldown();

    await act(async () => {
      fireEvent.click(resendButton());
    });

    await waitFor(() => expect(mocks.signInWithOtp).toHaveBeenCalledTimes(2));
    expect(mocks.signInWithOtp.mock.calls[1][0].email).toBe(
      "subbie@example.com",
    );
  });

  it("shuts the cooldown again after a successful resend", async () => {
    surface.mount();
    await sendFrom(surface.submit);
    await elapseCooldown();

    await act(async () => {
      fireEvent.click(resendButton());
    });

    await waitFor(() =>
      expect(resendButton().hasAttribute("disabled")).toBe(true),
    );
    // Says so, rather than leaving a press that produced no visible change.
    // Matched on "sent again" rather than "sent": the sign-up card already says
    // "We've sent a link", so the looser pattern would pass without any
    // acknowledgement being added at all.
    expect(screen.getByRole("status").textContent).toMatch(/sent again/i);
  });

  it("keeps the card, and the address, when a resend is rate limited", async () => {
    surface.mount();
    await sendFrom(surface.submit);
    await elapseCooldown();

    mocks.signInWithOtp.mockResolvedValue({
      error: { code: "over_email_send_rate_limit", status: 429 },
    });
    await act(async () => {
      fireEvent.click(resendButton());
    });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/few minutes/i);
    expect(alert.textContent).not.toMatch(/check the address/i);
    // Falling back to the empty form would discard the address and restore the
    // retype dead end this affordance exists to remove.
    expect(screen.getByText("subbie@example.com")).toBeTruthy();
    expect(screen.queryByLabelText(/email/i)).toBeNull();
  });
});

describe("the two cards keep their own voice", () => {
  // /login must not confirm that an address has access, so its card hedges and
  // its resend adds no state that distinguishes a known address from an unknown
  // one. SignupForm can state plainly that a link went out — an unknown address
  // is the expected case there.
  it("does not turn the sign-in hedge into a confirmation", async () => {
    signIn();
    await sendFrom(/email me a sign-in link/i);
    await elapseCooldown();
    await act(async () => {
      fireEvent.click(resendButton());
    });

    await waitFor(() => expect(mocks.signInWithOtp).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("status").textContent).toMatch(/has access/i);
  });

  it("still refuses to create an account when the staff door resends", async () => {
    signIn();
    await sendFrom(/email me a sign-in link/i);
    await elapseCooldown();
    await act(async () => {
      fireEvent.click(resendButton());
    });

    await waitFor(() => expect(mocks.signInWithOtp).toHaveBeenCalledTimes(2));
    expect(mocks.signInWithOtp.mock.calls[1][0]).toMatchObject({
      options: { shouldCreateUser: false },
    });
  });

  it("still provisions when the sign-up door resends", async () => {
    signUp();
    await sendFrom(/create my account/i);
    await elapseCooldown();
    await act(async () => {
      fireEvent.click(resendButton());
    });

    await waitFor(() => expect(mocks.signInWithOtp).toHaveBeenCalledTimes(2));
    expect(mocks.signInWithOtp.mock.calls[1][0]).toMatchObject({
      options: { shouldCreateUser: true },
    });
  });
});
