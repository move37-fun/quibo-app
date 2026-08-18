// @vitest-environment jsdom

/**
 * The property under test is ONE OPTION: `shouldCreateUser`.
 *
 * It is the whole reason SignupForm exists apart from LoginForm, and it is
 * invisible in the rendered output — both forms take an email and say "check
 * your email". So nothing but an assertion on the call itself can tell them
 * apart, and a regression (someone consolidating the two components behind a
 * prop, and defaulting it wrong) would silently restore the state this work
 * existed to fix: a dashboard no real customer can sign in to, because an
 * unknown address gets no link.
 *
 * The LoginForm case is the control. Without it, an assertion that signup
 * provisions would still pass if BOTH forms provisioned — which is the
 * dangerous direction, since /login is the door staff use.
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
import { SignupForm } from "./SignupForm";

const mocks = vi.hoisted(() => ({
  signInWithOtp: vi.fn(),
  signInWithOAuth: vi.fn(),
}));

vi.mock("@/lib/supabase/auth-browser", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      signInWithOtp: mocks.signInWithOtp,
      signInWithOAuth: mocks.signInWithOAuth,
    },
  }),
}));

beforeEach(() => {
  mocks.signInWithOtp.mockReset().mockResolvedValue({ error: null });
  mocks.signInWithOAuth.mockReset().mockResolvedValue({ error: null });
});

afterEach(cleanup);

async function submit(label: RegExp, email = "subbie@example.com") {
  fireEvent.change(screen.getByLabelText(/email/i), {
    target: { value: email },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: label }));
  });
}

describe("SignupForm — the provisioning half", () => {
  it("asks Supabase to CREATE the account for an unknown address", async () => {
    render(<SignupForm url="https://p.supabase.co" anonKey="anon" />);
    await submit(/create my account/i);

    await waitFor(() => expect(mocks.signInWithOtp).toHaveBeenCalledTimes(1));
    expect(mocks.signInWithOtp.mock.calls[0][0]).toMatchObject({
      email: "subbie@example.com",
      options: { shouldCreateUser: true },
    });
  });

  it("trims the address, so a stray space can't provision a second account", async () => {
    render(<SignupForm url="https://p.supabase.co" anonKey="anon" />);
    await submit(/create my account/i, "  subbie@example.com  ");

    await waitFor(() => expect(mocks.signInWithOtp).toHaveBeenCalledTimes(1));
    expect(mocks.signInWithOtp.mock.calls[0][0].email).toBe(
      "subbie@example.com",
    );
  });

  it("sends the link back to the shared /auth/callback, minting no new session surface", async () => {
    render(<SignupForm url="https://p.supabase.co" anonKey="anon" />);
    await submit(/create my account/i);

    await waitFor(() => expect(mocks.signInWithOtp).toHaveBeenCalledTimes(1));
    expect(mocks.signInWithOtp.mock.calls[0][0].options.emailRedirectTo).toBe(
      `${window.location.origin}/auth/callback`,
    );
  });

  it("reports a send failure instead of claiming the account was created", async () => {
    mocks.signInWithOtp.mockResolvedValue({ error: { message: "nope" } });
    render(<SignupForm url="https://p.supabase.co" anonKey="anon" />);
    await submit(/create my account/i);

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/check your email/i)).toBeNull();
  });

  // The project-wide email ceiling is 30/hour (measured 17 Aug 2026) and is
  // genuinely reachable by a batch of ten plus resends. Past it the customer gets
  // no account and no link, so the one thing shown to them must not be advice
  // that cannot work.
  it("does not blame the address when the project email limit is hit", async () => {
    mocks.signInWithOtp.mockResolvedValue({
      error: {
        code: "over_email_send_rate_limit",
        status: 429,
        message: "email rate limit exceeded",
      },
    });
    render(<SignupForm url="https://p.supabase.co" anonKey="anon" />);
    await submit(/create my account/i);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/few minutes/i);
    expect(alert.textContent).not.toMatch(/check the address/i);
  });
});

describe("LoginForm — the control", () => {
  // /login is the door STAFF use. If this ever flips to true, the staff surface
  // becomes an account-creation endpoint, which is exactly what the split of
  // these two components exists to prevent.
  it("still refuses to create an account from the shared sign-in door", async () => {
    render(
      <LoginForm
        url="https://p.supabase.co"
        anonKey="anon"
        accountsEnabled={true}
      />,
    );
    await submit(/email me a sign-in link/i);

    await waitFor(() => expect(mocks.signInWithOtp).toHaveBeenCalledTimes(1));
    expect(mocks.signInWithOtp.mock.calls[0][0]).toMatchObject({
      options: { shouldCreateUser: false },
    });
  });

  // The rate limit is per PROJECT, not per form, so a batch of customer signups
  // can lock a staff member out of this door. Pinned here because the two forms
  // must not drift back apart on this one message — /login is the surface where
  // a colleague hunting a non-existent typo has no other way in.
  it("gives the same blameless copy when the shared email limit is hit", async () => {
    mocks.signInWithOtp.mockResolvedValue({
      error: { code: "over_email_send_rate_limit", status: 429 },
    });
    render(
      <LoginForm
        url="https://p.supabase.co"
        anonKey="anon"
        accountsEnabled={true}
      />,
    );
    await submit(/email me a sign-in link/i);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/few minutes/i);
    expect(alert.textContent).not.toMatch(/check the address/i);
  });

  // The reported failure, end to end through the component. shouldCreateUser is
  // false here, so a first-time address comes back 422 otp_disabled — and the
  // form used to answer that with "check the address", which is wrong twice
  // over: the address is fine, and no retry from this form can ever work.
  it("tells an unknown address to create an account instead of blaming it", async () => {
    mocks.signInWithOtp.mockResolvedValue({
      error: {
        code: "otp_disabled",
        status: 422,
        message: "Signups not allowed for otp",
      },
    });
    render(
      <LoginForm
        url="https://p.supabase.co"
        anonKey="anon"
        accountsEnabled={true}
      />,
    );
    await submit(/email me a sign-in link/i);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/couldn't find an account/i);
    expect(alert.textContent).not.toMatch(/check the address/i);
  });

  // Admin-only environment: /signup 404s, so the copy must ask for an invite
  // rather than send a colleague to a dead route.
  it("asks for an invite when sign-up does not exist in this environment", async () => {
    mocks.signInWithOtp.mockResolvedValue({
      error: { code: "otp_disabled", status: 422 },
    });
    render(
      <LoginForm
        url="https://p.supabase.co"
        anonKey="anon"
        accountsEnabled={false}
      />,
    );
    await submit(/email me a sign-in link/i);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/invite/i);
    expect(alert.textContent).not.toMatch(/create an account/i);
  });
});
