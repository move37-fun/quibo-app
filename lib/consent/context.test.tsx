// @vitest-environment jsdom

/**
 * The consent module's first tests. What matters here is that the route gate
 * changes what the context REPORTS without touching what the user CHOSE — the
 * stored cookie has to survive a trip through /admin.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT } from "@/config/consent";
import { CookieConsentProvider, useConsent } from "./context";

// usePathname is the only router API the provider touches.
const mocks = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));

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
