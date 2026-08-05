// @vitest-environment jsdom

/**
 * Guards the privacy property, not just the render: consent is a domain-wide
 * cookie, so a staff member who accepted analytics on the marketing site was
 * loading the pixel on /admin too. Meta's PageView carries the page URL, which
 * means /admin/leads/<uuid> — an internal record view — reached Meta.
 *
 * The public-route case is the control. Without it a null-on-/admin assertion
 * would pass even if the component were broken into never rendering.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT } from "@/config/consent";
import { CookieConsentProvider } from "@/lib/consent/context";
import { MetaPixel } from "./MetaPixel";

const mocks = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));

// A div, not a real <script>: we only need to detect that the pixel bootstrap
// was rendered, and jsdom need not execute anything.
vi.mock("next/script", () => ({
  default: ({ id }: { id?: string }) => (
    <div data-testid={id ?? "next-script"} />
  ),
}));

function grantConsentCookie() {
  const value = { v: CONSENT.VERSION, analytics_ads: true, ts: 0 };
  // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
  document.cookie = `${CONSENT.COOKIE_NAME}=${encodeURIComponent(
    JSON.stringify(value),
  )}; Path=/`;
}

function renderPixel() {
  return render(
    <CookieConsentProvider>
      <MetaPixel />
    </CookieConsentProvider>,
  );
}

describe("MetaPixel", () => {
  beforeEach(() => {
    mocks.pathname = "/";
    grantConsentCookie();
  });

  afterEach(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
    document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
    // RTL's auto-cleanup only runs with `globals: true`, which this repo doesn't set.
    cleanup();
  });

  it("loads on a public route once analytics is granted", () => {
    renderPixel();
    expect(screen.getByTestId("meta-pixel-base")).toBeTruthy();
  });

  it("does not load on an internal route even with consent granted", () => {
    mocks.pathname = "/admin/leads/abc-123";
    const { container } = renderPixel();
    expect(screen.queryByTestId("meta-pixel-base")).toBeNull();
    // Nothing at all, including the <noscript> beacon img.
    expect(container.innerHTML).toBe("");
  });
});
