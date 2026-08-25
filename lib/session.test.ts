// @vitest-environment jsdom

/**
 * The split between the two session ids.
 *
 * `qb_sid` is the STRICTLY NECESSARY one: it binds a captured lead to the
 * browser that captured it so the in-calculator bank-statement upload can prove
 * ownership. It is minted only once the subbie has asked for that service.
 *
 * `qb_asid` is the ANALYTICS one: it stitches a visitor's events together and
 * is therefore non-essential under PECR, so it exists only while analytics
 * consent is granted.
 *
 * The load-bearing assertion in this file is that the analytics door NEVER
 * reads or mints the functional cookie — reusing `qb_sid` for stitching is
 * exactly the conflation this split removes, and it would silently restore a
 * non-consented analytics identifier.
 */

import { afterEach, describe, expect, it } from "vitest";
import { CONSENT } from "@/config/consent";
import {
  getOrCreateFunctionalSessionId,
  resolveEventSessionId,
} from "./session";

/** Wipe every cookie this module or the consent layer might have written. */
function clearCookies() {
  for (const entry of document.cookie.split("; ")) {
    const name = entry.split("=")[0];
    if (!name) continue;
    // biome-ignore lint/suspicious/noDocumentCookie: test teardown needs raw cookie access
    document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
}

/** Store a consent choice the way lib/consent/cookie.ts writes it. */
function setConsent(analyticsAds: boolean) {
  const value = { v: CONSENT.VERSION, analytics_ads: analyticsAds, ts: 0 };
  // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
  document.cookie = `${CONSENT.COOKIE_NAME}=${encodeURIComponent(
    JSON.stringify(value),
  )}; Path=/`;
}

const hasCookie = (name: string) =>
  document.cookie.split("; ").some((c) => c.startsWith(`${name}=`));

afterEach(clearCookies);

describe("getOrCreateFunctionalSessionId", () => {
  it("mints qb_sid and returns the same id on a second call", () => {
    const first = getOrCreateFunctionalSessionId();

    expect(first).not.toBe("");
    expect(hasCookie("qb_sid")).toBe(true);
    expect(getOrCreateFunctionalSessionId()).toBe(first);
  });

  it("mints qb_sid even when analytics consent is rejected", () => {
    // It is strictly necessary for the upload the subbie just asked for, so it
    // is not the analytics choice's to withhold.
    setConsent(false);

    expect(getOrCreateFunctionalSessionId()).not.toBe("");
    expect(hasCookie("qb_sid")).toBe(true);
  });

  it("does not mint the analytics cookie", () => {
    getOrCreateFunctionalSessionId();

    expect(hasCookie("qb_asid")).toBe(false);
  });
});

describe("resolveEventSessionId", () => {
  it("returns an unpersisted id when no consent choice has been made", () => {
    const session = resolveEventSessionId();

    expect(session.id).not.toBe("");
    expect(session.known).toBe(false);
    expect(hasCookie("qb_asid")).toBe(false);
    expect(hasCookie("qb_sid")).toBe(false);
  });

  it("returns an unpersisted id when analytics consent is rejected", () => {
    setConsent(false);

    const session = resolveEventSessionId();

    expect(session.known).toBe(false);
    expect(hasCookie("qb_asid")).toBe(false);
  });

  it("gives a different id each time while consent is absent", () => {
    // Nothing is stored, so nothing can stitch these events together — that is
    // the point, not a defect.
    expect(resolveEventSessionId().id).not.toBe(resolveEventSessionId().id);
  });

  it("mints qb_asid and reports it as known once analytics consent is granted", () => {
    setConsent(true);

    const session = resolveEventSessionId();

    expect(session.known).toBe(true);
    expect(hasCookie("qb_asid")).toBe(true);
    expect(resolveEventSessionId().id).toBe(session.id);
  });

  it("never reuses the functional qb_sid cookie for analytics", () => {
    // The whole split: a subbie who captured a lead (so holds qb_sid) but has
    // not accepted analytics must not be stitched by that functional cookie.
    const functional = getOrCreateFunctionalSessionId();

    const session = resolveEventSessionId();

    expect(session.id).not.toBe(functional);
    expect(session.known).toBe(false);
  });

  it("keeps the analytics id distinct from the functional id when both exist", () => {
    setConsent(true);
    const functional = getOrCreateFunctionalSessionId();

    const session = resolveEventSessionId();

    expect(session.known).toBe(true);
    expect(session.id).not.toBe(functional);
  });

  it("stores nothing on an internal staff route, even with consent granted", () => {
    // `quibo_consent` is Path=/ and domain-wide, so a staff member who accepted
    // analytics on the marketing site carries that grant onto /admin. The
    // provider already forces `analyticsGranted` false there — this function is
    // called from `track()`, which does NOT go through the provider, so without
    // its own check the two would disagree and an admin page would mint an
    // analytics cookie the consent layer says is not granted there.
    setConsent(true);
    window.history.pushState(null, "", "/admin/leads/abc");

    const session = resolveEventSessionId();

    expect(session.known).toBe(false);
    expect(hasCookie("qb_asid")).toBe(false);

    window.history.pushState(null, "", "/");
  });
});
