// @vitest-environment jsdom

/**
 * The consent module's first tests. What matters here is that the route gate
 * changes what the context REPORTS without touching what the user CHOSE — the
 * stored cookie has to survive a trip through /admin.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT } from "@/config/consent";
import { CookieConsentProvider, useConsent } from "./context";

// usePathname is the only router API the provider touches.
const mocks = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));

// The provider now reports each choice through track(); assert on the call
// rather than on a network POST.
const trackMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/track", () => ({ track: trackMock }));

/** Write a valid, current-version "analytics granted" cookie. */
function grantConsentCookie() {
  const value = { v: CONSENT.VERSION, analytics_ads: true, ts: 0 };
  // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
  document.cookie = `${CONSENT.COOKIE_NAME}=${encodeURIComponent(
    JSON.stringify(value),
  )}; Path=/`;
}

function Probe() {
  const { analyticsGranted, suppressed, bannerOpen, decided } = useConsent();
  return (
    <span data-testid="probe">
      {JSON.stringify({ analyticsGranted, suppressed, bannerOpen, decided })}
    </span>
  );
}

function renderProbe() {
  render(
    <CookieConsentProvider>
      <Probe />
    </CookieConsentProvider>,
  );
  return JSON.parse(screen.getByTestId("probe").textContent ?? "{}") as {
    analyticsGranted: boolean;
    suppressed: boolean;
    bannerOpen: boolean;
    decided: boolean;
  };
}

describe("CookieConsentProvider route gating", () => {
  beforeEach(() => {
    mocks.pathname = "/";
    grantConsentCookie();
  });

  afterEach(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
    document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
    // RTL's auto-cleanup only runs with `globals: true`, which this repo doesn't
    // set (see components/admin/AutoRefresh.test.tsx) — without this, each `it`
    // in this describe leaves its rendered probe in the DOM and getByTestId
    // throws "multiple elements found" from the second test onward.
    cleanup();
  });

  it("honours a granted choice on a public route", () => {
    expect(renderProbe()).toMatchObject({
      analyticsGranted: true,
      suppressed: false,
    });
  });

  it("reports analytics as not granted on an internal route", () => {
    mocks.pathname = "/admin/leads/abc-123";
    expect(renderProbe()).toMatchObject({
      analyticsGranted: false,
      suppressed: true,
      bannerOpen: false,
    });
  });

  // /dashboard is the CUSTOMER dashboard from Task 9 onward, not a staff
  // placeholder — the provider must stop suppressing consent there (subpath
  // coverage for isInternalRoute itself lives in lib/consent/routes.test.ts).
  it("does not suppress the consent banner on the customer dashboard", () => {
    mocks.pathname = "/dashboard";
    expect(renderProbe()).toMatchObject({
      analyticsGranted: true,
      suppressed: false,
    });
  });

  /**
   * ⛔ FINDING 15. The Pixel reports the full document URL, and on these routes
   * that URL IS a live credential — a 90-day link into the subbie's own case.
   * It was on no suppression list at all.
   */
  it("withholds analytics on a credential-bearing route", () => {
    mocks.pathname = "/upload/tok_abcdef";
    expect(renderProbe()).toMatchObject({ analyticsGranted: false });
  });

  it("still offers the banner there, because the subbie IS the data subject", () => {
    // THE ASYMMETRY IS THE FIX. Suppressing the banner is right for staff —
    // "staff are not the data subjects" — and wrong for a customer looking at
    // their own documents. `suppressed` stays FALSE so the banner renders and a
    // choice can still be made and changed.
    mocks.pathname = "/upload/tok_abcdef";
    expect(renderProbe()).toMatchObject({
      analyticsGranted: false,
      suppressed: false,
    });
  });

  it("covers the estimate and connect links, which carry tokens too", () => {
    // /estimate is deliberately the SAME token as /upload, so covering only one
    // would shut half a door; /connect carries the bank-feed link token.
    mocks.pathname = "/estimate/tok_abcdef";
    expect(renderProbe()).toMatchObject({ analyticsGranted: false });
    cleanup();
    mocks.pathname = "/connect/tok_abcdef";
    expect(renderProbe()).toMatchObject({ analyticsGranted: false });
  });

  it("leaves the stored choice untouched on a credential-bearing route", () => {
    // Derived, never destructive — the same rule the internal gate follows. A
    // subbie who accepted analytics must still have analytics on the marketing
    // pages after visiting their upload link.
    mocks.pathname = "/upload/tok_abcdef";
    renderProbe();
    cleanup();
    mocks.pathname = "/";
    expect(renderProbe()).toMatchObject({ analyticsGranted: true });
  });

  it("still reports a choice as decided on an internal route", () => {
    mocks.pathname = "/admin";
    // `decided` answers "has the user chosen", which the route doesn't change.
    expect(renderProbe()).toMatchObject({ decided: true, suppressed: true });
  });

  it("leaves the stored choice untouched on an internal route", () => {
    mocks.pathname = "/admin";
    renderProbe();
    // The gate must be derived, never destructive — returning to a public page
    // has to restore the user's real preference.
    expect(decodeURIComponent(document.cookie)).toContain(
      '"analytics_ads":true',
    );
  });
});

/**
 * The consent_choice event. The point of these is the REJECTION path: the
 * `quibo_consent` cookie never leaves the browser, so this event is the only
 * record that a choice was made, and a consent-gated tracker could never see a
 * "no". The session-id rules are load-bearing rather than incidental — minting
 * `qb_sid` here would store a non-essential analytics cookie on the device of
 * someone who has just refused analytics.
 */
describe("CookieConsentProvider consent_choice event", () => {
  /** Buttons for the two ways a visitor answers the banner. */
  function Choices() {
    const { acceptAll, rejectAll } = useConsent();
    return (
      <>
        <button type="button" onClick={acceptAll}>
          accept
        </button>
        <button type="button" onClick={rejectAll}>
          reject
        </button>
      </>
    );
  }

  function renderChoices() {
    render(
      <CookieConsentProvider>
        <Choices />
      </CookieConsentProvider>,
    );
  }

  /** The payload of the single consent_choice call. */
  function payload() {
    expect(trackMock).toHaveBeenCalledTimes(1);
    const [event, data, context] = trackMock.mock.calls[0];
    expect(event).toBe("consent_choice");
    return { data, context } as {
      data: Record<string, unknown>;
      context: { sessionId?: string };
    };
  }

  beforeEach(() => {
    mocks.pathname = "/";
    trackMock.mockClear();
  });

  afterEach(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
    document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
    // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
    document.cookie = "qb_sid=; Path=/; Max-Age=0";
    cleanup();
  });

  it("records an acceptance", () => {
    renderChoices();
    fireEvent.click(screen.getByText("accept"));
    expect(payload().data).toMatchObject({
      granted: true,
      category: CONSENT.CATEGORIES.ANALYTICS_ADS,
      version: CONSENT.VERSION,
    });
  });

  // The half a consent-gated tracker can never see, and the reason this exists.
  it("records a rejection", () => {
    renderChoices();
    fireEvent.click(screen.getByText("reject"));
    expect(payload().data).toMatchObject({ granted: false });
  });

  // The session id itself is resolved inside `track()` (see
  // lib/analytics/track.test.ts) — this file mocks track, so it cannot and
  // should not assert on ids. What IS this provider's job is the ORDERING: the
  // choice must already be stored when the event fires, or `track()` would
  // resolve the session against the PREVIOUS choice. Rejecting would then still
  // be stitched, and accepting would not be.
  it("stores the choice before firing the event", () => {
    let consentAtFireTime: string | undefined;
    trackMock.mockImplementation(() => {
      consentAtFireTime = document.cookie;
    });

    renderChoices();
    fireEvent.click(screen.getByText("accept"));

    expect(consentAtFireTime).toContain(CONSENT.COOKIE_NAME);
    expect(consentAtFireTime).toContain(
      encodeURIComponent('"analytics_ads":true'),
    );
  });

  it("stores a rejection before firing the event too", () => {
    let consentAtFireTime: string | undefined;
    trackMock.mockImplementation(() => {
      consentAtFireTime = document.cookie;
    });

    renderChoices();
    fireEvent.click(screen.getByText("reject"));

    expect(consentAtFireTime).toContain(
      encodeURIComponent('"analytics_ads":false'),
    );
  });

  it("marks a first decision as unchanged", () => {
    renderChoices();
    fireEvent.click(screen.getByText("accept"));
    expect(payload().data).toMatchObject({ changed: false });
  });

  // Re-deciding through the footer's "Cookie settings" is one person changing
  // their mind. Counting it as a fresh visitor would inflate the accept rate.
  it("marks a re-decision as changed", () => {
    grantConsentCookie();
    renderChoices();
    fireEvent.click(screen.getByText("reject"));
    expect(payload().data).toMatchObject({ granted: false, changed: true });
  });

  // The payload is the choice and nothing else — no contact detail, no figure,
  // and no identifier beyond the session id already on the row.
  it("carries no identifier beyond the session id", () => {
    renderChoices();
    fireEvent.click(screen.getByText("accept"));
    // `sessionKnown` is no longer listed here: `track()` stamps it, so it is not
    // part of what this provider passes. lib/analytics/track.test.ts asserts it.
    expect(Object.keys(payload().data).sort()).toEqual([
      "category",
      "changed",
      "granted",
      "version",
    ]);
  });
});
