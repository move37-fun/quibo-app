// @vitest-environment jsdom

/**
 * Guards the privacy property, not just the render: consent is a domain-wide
 * cookie, so a staff member who accepted analytics on the marketing site was
 * loading the pixel on /admin too. Meta's PageView carries the page URL, which
 * means /admin/leads/<uuid> — an internal record view — reached Meta.
 *
 * The public-route case is the control. Without it a null-on-/admin assertion
 * would pass even if the component were broken into never rendering.
 *
 * The last two cases guard a SECOND property, added when the pixel id became
 * production-only: an absent id must mean no script and no beacon, because that
 * is what staging and every fresh clone now build with. Without that guard,
 * silently restoring a bare `vars.` reference in deploy.yml — or a default id in
 * .env.example — would resume polluting the live dataset with staging traffic,
 * and no test would notice.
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
    // renderWithPixelId stubs the id and drops the module cache; leave neither
    // behind, or a later test in this file would run against the wrong graph.
    vi.unstubAllEnvs();
    vi.resetModules();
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

  /**
   * Render against a FRESHLY evaluated module graph so the module-scope
   * `PIXEL_ID` picks up `value`. vitest.config.ts injects a dummy id globally
   * (otherwise the route-gating tests above would pass vacuously), so reaching
   * the no-id branch needs `resetModules` — `vi.stubEnv` on its own is too late,
   * because the constant was already captured at first import.
   *
   * The provider MUST be re-imported from the same post-reset graph. Importing
   * it at top level would leave the component reading a different React context
   * instance, and `useConsent` throws outside a provider — loudly, which is why
   * this cannot quietly degrade into testing the wrong thing.
   */
  async function renderWithPixelId(value: string) {
    vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", value);
    vi.resetModules();
    const [{ MetaPixel: Fresh }, { CookieConsentProvider: FreshProvider }] =
      await Promise.all([
        import("./MetaPixel"),
        import("@/lib/consent/context"),
      ]);
    return render(
      <FreshProvider>
        <Fresh />
      </FreshProvider>,
    );
  }

  it("renders nothing when no pixel id is configured", async () => {
    // The empty string is exactly what a staging deploy and a fresh clone build
    // with; an unset var takes the same falsy branch.
    const { container } = await renderWithPixelId("");
    expect(container.innerHTML).toBe("");
  });

  it("still loads when an id IS configured, so the case above is not vacuous", async () => {
    await renderWithPixelId("0000000000000000");
    expect(screen.getByTestId("meta-pixel-base")).toBeTruthy();
  });
});
