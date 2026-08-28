// @vitest-environment jsdom

/**
 * The banner used to render on every route, so it sat on top of the admin
 * dashboard — on /admin/whatsapp it covered several conversation rows. It is
 * deliberately kept mounted when closed (parked off-screen so reopening
 * re-animates), which is why "closed" is not good enough here: on an internal
 * route it must not be in the DOM at all.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT } from "@/config/consent";
import { CookieConsentProvider } from "@/lib/consent/context";
import { CookieConsent } from "./cookie-consent";

const mocks = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));

function renderBanner() {
  return render(
    <CookieConsentProvider>
      <CookieConsent />
    </CookieConsentProvider>,
  );
}

describe("CookieConsent", () => {
  beforeEach(() => {
    mocks.pathname = "/";
    // No stored choice ⇒ an undecided visitor, so the banner wants to open.
    // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
    document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
  });

  afterEach(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
    document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
    // RTL's auto-cleanup only runs with `globals: true`, which this repo doesn't set.
    cleanup();
  });

  it("shows for an undecided visitor on a public route", async () => {
    renderBanner();
    // isOpen is set inside a requestAnimationFrame, so this must await. Until
    // then the dialog carries aria-hidden and findByRole ignores it.
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("renders nothing at all on an internal route", () => {
    mocks.pathname = "/admin/whatsapp";
    const { container } = renderBanner();
    // Not merely closed — absent. A parked-off-screen Card would still be DOM
    // inside the admin shell.
    expect(container.innerHTML).toBe("");
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });

  /**
   * The legal assertion, not a styling one: PECR wants refusing to be as easy
   * as accepting. Comparing the full className is deliberate — it catches a
   * `variant` change AND a `size` change, which is exactly how the asymmetry
   * would come back (the buttons were `secondary` vs primary until
   * 2026-08-28). jsdom computes no layout, so the class list is the only
   * observable difference in prominence here.
   */
  it("gives Reject and Accept identical prominence", async () => {
    renderBanner();
    const reject = await screen.findByRole("button", {
      name: CONSENT.COPY.REJECT,
    });
    const accept = await screen.findByRole("button", {
      name: CONSENT.COPY.ACCEPT,
    });
    expect(reject.className).toBe(accept.className);
  });

  /**
   * The mini bar has no room for the two Switch rows, so preferences moved into
   * a dialog. The switch must NOT be reachable from the bar itself — if it were,
   * the bar has grown back into the card this change removed.
   */
  it("opens the per-category preferences in a dialog, not inline", async () => {
    renderBanner();
    // Queried by role, not by label: Base UI's Switch renders BOTH a
    // `role="switch"` span and a hidden checkbox input that the <Label
    // htmlFor> points at, so a ByLabelText query matches two nodes and throws.
    expect(screen.queryByRole("switch")).toBeNull();

    const manage = await screen.findByRole("button", {
      name: CONSENT.COPY.MANAGE,
    });
    manage.click();

    const toggle = await screen.findByRole("switch", {
      name: CONSENT.COPY.ANALYTICS_ADS_LABEL,
    });
    // Opt-in, never pre-ticked — the invariant the dialog move must not disturb.
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });
});
