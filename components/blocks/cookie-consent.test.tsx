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
});
