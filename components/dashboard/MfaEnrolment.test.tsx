// @vitest-environment jsdom

/**
 * Enrolment's three states and the two properties that protect the customer.
 *
 * 1. The MANUAL-ENTRY SECRET must be shown beside the QR code. Plenty of
 *    subbies browse on the same phone the authenticator lives on, where there
 *    is no second camera to scan with.
 * 2. A WRONG CODE MUST NOT DISCARD the enrolment in progress. The QR has
 *    already been scanned into their app by then; throwing it away over a
 *    mistyped digit means starting again and leaves an orphaned unverified
 *    factor behind.
 *
 * The lockout warning is asserted too, because it is the thing standing between
 * "I lost my phone" and "I have lost my tax refund" — Supabase issues no
 * recovery codes.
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
import { MfaEnrolment } from "./MfaEnrolment";

const SECRET = "JBSWY3DPEHPK3PXP";

const state = vi.hoisted(() => ({
  totp: [] as { id: string; friendly_name?: string }[],
  verifyError: null as { message: string } | null,
  enrollError: null as { message: string } | null,
  unenrolled: null as string | null,
  refreshed: false,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: () => {
      state.refreshed = true;
    },
  }),
}));

vi.mock("@/lib/supabase/auth-browser", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      mfa: {
        listFactors: async () => ({ data: { totp: state.totp }, error: null }),
        enroll: async () => ({
          data: state.enrollError
            ? null
            : {
                id: "factor-new",
                totp: {
                  qr_code: "<svg><title>QR</title></svg>",
                  secret: "JBSWY3DPEHPK3PXP",
                },
              },
          error: state.enrollError,
        }),
        challengeAndVerify: async () => ({
          data: null,
          error: state.verifyError,
        }),
        unenroll: async ({ factorId }: { factorId: string }) => {
          state.unenrolled = factorId;
          return { data: null, error: null };
        },
      },
    },
  }),
}));

vi.mock("@/lib/analytics/track", () => ({ track: vi.fn() }));

beforeEach(() => {
  state.totp = [];
  state.verifyError = null;
  state.enrollError = null;
  state.unenrolled = null;
  state.refreshed = false;
});

afterEach(cleanup);

async function renderForm() {
  await act(async () => {
    render(<MfaEnrolment url="https://p.supabase.co" anonKey="anon" />);
  });
}

async function click(name: RegExp) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

async function typeCode(value: string) {
  await act(async () => {
    fireEvent.change(screen.getByLabelText(/code/i), { target: { value } });
  });
}

describe("MfaEnrolment", () => {
  it("walks an unenrolled customer through the QR code and a verified code", async () => {
    await renderForm();
    await click(/set up/i);

    // Manual-entry key alongside the QR, for same-device enrolment.
    expect(screen.getByText(SECRET)).toBeTruthy();

    await typeCode("123456");
    await click(/confirm/i);

    await waitFor(() => expect(state.refreshed).toBe(true));
  });

  it("explains a wrong code without discarding the enrolment in progress", async () => {
    state.verifyError = { message: "Invalid TOTP code entered" };
    await renderForm();
    await click(/set up/i);
    await typeCode("000000");
    await click(/confirm/i);

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/didn't match/i);
    });
    // Still mid-enrolment: the same secret is on screen, so the customer can
    // retype rather than re-scan.
    expect(screen.getByText(SECRET)).toBeTruthy();
  });

  it("warns about lockout before the customer commits", async () => {
    await renderForm();
    expect(screen.getByText(/lose access to your authenticator/i)).toBeTruthy();
  });

  it("lets an enrolled customer remove their factor", async () => {
    state.totp = [{ id: "factor-1", friendly_name: "Phone" }];
    await renderForm();

    await click(/remove/i);
    await waitFor(() => expect(state.unenrolled).toBe("factor-1"));
  });

  it("reports a failure to start enrolment rather than showing an empty QR", async () => {
    state.enrollError = { message: "mfa_enroll_failed" };
    await renderForm();
    await click(/set up/i);

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/try again/i);
    });
    expect(screen.queryByText(SECRET)).toBeNull();
  });
});
