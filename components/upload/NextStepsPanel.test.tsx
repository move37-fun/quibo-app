// @vitest-environment jsdom

/**
 * Tests for the panel that joins a successful CIS upload to the (already-live)
 * payment rail. See NextStepsPanel.tsx for why this exists — in short, the
 * upload page used to be a cul-de-sac, and this is the deliberate route onward.
 *
 * What matters most here, and what a regression would NOT make obviously
 * broken on screen: the fee reads from config rather than a hardcoded literal
 * (so it tracks the published bands rather than drifting from them — ⚠️ it tracked
 * INTRODUCTORY_FEE_AMOUNT until Rich ended the £10 on 29 Aug 2026), the CTA
 * is a button that fires the sign-in-link endpoint rather than a link to
 * /signup (nothing to type — the account and address already exist), the
 * confirmation state names the junk folder — silently dropping that sentence
 * would make the commonest failure mode (Outlook/Hotmail junking our auth
 * mail) invisible to the one person who could act on it — and the CTA is
 * gated on `accountsEnabled` (fix round 1): with the dashboard dark the button
 * must not render at all, since pressing it would send a genuine email whose
 * destination 404s.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FEE_BAND_BOUNDARY_PENCE,
  INTRODUCTORY_FEE_AMOUNT,
  QUIBO_FEE_AMOUNT,
  QUIBO_FEE_LOWER_BAND_AMOUNT,
} from "@/config/billing";
import { NextStepsPanel } from "./NextStepsPanel";

// NB: this repo has no `@testing-library/jest-dom`, so assertions use
// `toBeTruthy()` rather than `toBeInTheDocument()` (matches OnlineHandover.test.tsx).

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own — matches SignupForm.test.tsx.
afterEach(cleanup);

/** A JSON Response, matching the shape /api/upload/sign-in-link actually returns. */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("NextStepsPanel", () => {
  it("quotes the half-price launch offer to a waitlist member without old bands", () => {
    render(
      <NextStepsPanel
        token="tok_1"
        offer={{ kind: "member", percent: 50 }}
        launchPricePence={9_901}
      />,
    );
    expect(screen.getByText(/£49\.51/)).toBeTruthy();
    expect(screen.queryByText(/£99/)).toBeNull();
  });
  it("names the fee from config and its trigger, and offers one-tap sign-in", () => {
    render(<NextStepsPanel token="tok_1" accountsEnabled />);

    // The fee comes from config, never a literal — so this asserts against the
    // config values rather than hardcoded "£49"/"£99" that could drift from them
    // silently. BOTH bands and the boundary are named: a subbie whose refund
    // clears £999 must not meet the higher band for the first time at the card
    // step. The boundary is inclusive, hence "or more".
    const lower = `£${QUIBO_FEE_LOWER_BAND_AMOUNT / 100}`;
    const upper = `£${QUIBO_FEE_AMOUNT / 100}`;
    const boundary = `£${FEE_BAND_BOUNDARY_PENCE / 100}`;
    expect(
      screen.getByText(
        new RegExp(`${lower}.*${upper}.*${boundary} or more`, "s"),
      ),
    ).toBeTruthy();
    expect(screen.getByText(/only.*when your return is ready/i)).toBeTruthy();
    // A BUTTON, not a link to /signup: the subbie types nothing.
    const cta = screen.getByRole("button", { name: /see my refund/i });
    expect(cta).toBeTruthy();
    expect(screen.queryByRole("link", { name: /sign in/i })).toBeNull();
  });

  // ⚠️ INVERTED 29 AUG 2026. This read "does not mention the £49/£99 bands, which no
  // new lead can be assigned" and asserted the bands were ABSENT. Ending the £10 swaps
  // which figure is the liability: quoting the discount a new lead cannot get is now
  // the way this panel would mislead someone into a £49 or £99 charge they never saw.
  it("does not mention the £10, which no new lead can be assigned", () => {
    // Default props (accountsEnabled omitted ⇒ false): the steps and fee are
    // unconditional, so this must hold whether or not the dashboard is lit.
    render(<NextStepsPanel token="tok_1" />);

    expect(
      screen.queryByText(new RegExp(`£${INTRODUCTORY_FEE_AMOUNT / 100}\\b`)),
    ).toBeNull();
  });

  // Campaign-3 decision 4. This is the moment Rich's doubt lands: documents handed
  // over, nothing to do but wait, and no login anywhere in the journey so far.
  it("tells the subbie their documents are kept and the link lasts 90 days", () => {
    // Unconditional, like the steps and the fee — true whatever the dashboard state.
    for (const accountsEnabled of [true, false]) {
      render(
        <NextStepsPanel token="tok_1" accountsEnabled={accountsEnabled} />,
      );
      expect(screen.getByText(/saved against your claim/i)).toBeTruthy();
      expect(screen.getByText(/90 days/i)).toBeTruthy();
      cleanup();
    }
  });

  it("promises no login email before one has been sent", () => {
    // ⚠️ Rich asked for "we've sent you an email with login" in the WhatsApp
    // (00:40:12). No email is sent at intake, and a magic link minted then would be
    // dead regardless — mailer_otp_exp is 3600s on both projects. So the junk-folder
    // line belongs in the SENT state, after "See my refund" actually sends one, and
    // must not appear in the idle state where it would be a promise of nothing.
    render(<NextStepsPanel token="tok_1" accountsEnabled={true} />);
    expect(screen.queryByText(/junk folder/i)).toBeNull();
  });

  it("shows the three steps and the fee even when accounts are dark", () => {
    // Value-before-price framing is true regardless of dashboard state — only
    // the CTA is gated. See the controller ruling in the fix-round report.
    render(<NextStepsPanel token="tok_1" accountsEnabled={false} />);

    expect(screen.getByText(/we check your documents/i)).toBeTruthy();
    const expectedFee = `£${QUIBO_FEE_LOWER_BAND_AMOUNT / 100}`;
    expect(screen.getByText(new RegExp(expectedFee))).toBeTruthy();
  });

  it("hides the button and shows a no-destination fallback when the dashboard is dark", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    // Omitting accountsEnabled exercises the default (false) — this component's
    // own "absent/false ⇒ no account link at all" convention.
    render(<NextStepsPanel token="tok_1" />);

    // No button: pressing it would send a genuine email pointing at a
    // destination (/auth/callback, /dashboard) that 404s in this environment.
    expect(screen.queryByRole("button", { name: /see my refund/i })).toBeNull();
    // JSX's `&apos;` decodes to a literal apostrophe in the rendered DOM text,
    // so the regex matches the real character, not the source-code entity.
    expect(screen.getByText(/we'll be in touch/i)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it("names the junk folder and shows the masked address after sending", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ ok: true, maskedEmail: "d••••@hotmail.co.uk" }),
        ),
    );
    render(<NextStepsPanel token="tok_1" accountsEnabled />);

    fireEvent.click(screen.getByRole("button", { name: /see my refund/i }));

    expect(await screen.findByText(/d••••@hotmail\.co\.uk/)).toBeTruthy();
    // Load-bearing, not politeness: Outlook junks Quibo's auth mail at SCL 5
    // despite SPF/DKIM/DMARC passing, and Hotmail addresses are common among
    // subbies. Without this sentence the commonest failure is completely silent.
    expect(screen.getByText(/junk/i)).toBeTruthy();

    vi.unstubAllGlobals();
  });

  it("posts the token so the route can identify the lead", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ ok: true, maskedEmail: "d••@x.com" }));
    vi.stubGlobal("fetch", fetchMock);
    render(<NextStepsPanel token="tok_abc" accountsEnabled />);

    fireEvent.click(screen.getByRole("button", { name: /see my refund/i }));
    await screen.findByText(/junk/i);

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/upload/sign-in-link",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ token: "tok_abc" }),
      }),
    );

    vi.unstubAllGlobals();
  });

  it("still confirms sending when maskedEmail is null, without showing 'null'", async () => {
    // findLeadForUnexpiredToken/emailFor can legitimately resolve to no address
    // on file — the route folds that into the same { ok: true, maskedEmail:
    // null } shape as an unknown token, on purpose (no enumeration). The panel
    // must not render the literal string "null" in that case.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ ok: true, maskedEmail: null })),
    );
    render(<NextStepsPanel token="tok_1" accountsEnabled />);

    fireEvent.click(screen.getByRole("button", { name: /see my refund/i }));

    expect(await screen.findByText(/junk/i)).toBeTruthy();
    expect(screen.queryByText(/null/i)).toBeNull();

    vi.unstubAllGlobals();
  });

  it("gives an honest retry message on rate_limited, not a generic error", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ ok: false, error: "rate_limited" }, 429),
        ),
    );
    render(<NextStepsPanel token="tok_1" accountsEnabled />);

    fireEvent.click(screen.getByRole("button", { name: /see my refund/i }));

    expect(await screen.findByText(/minute/i)).toBeTruthy();
    // The button should be gone/replaced by the message, not left showing a
    // generic failure — the whole point is that this is a known, honest state.
    expect(screen.queryByText(/something went wrong/i)).toBeNull();

    vi.unstubAllGlobals();
  });
});
