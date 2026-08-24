// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONSENT } from "@/config/consent";
import {
  type ResolvedTrackContext,
  setTracker,
  type TrackEvent,
  type TrackPayload,
} from "@/lib/analytics/track";
import { PageView } from "./PageView";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this the previous render leaks into the next case.
afterEach(cleanup);

interface Call {
  event: TrackEvent;
  payload?: TrackPayload;
  context?: ResolvedTrackContext;
}

const calls: Call[] = [];

/**
 * Clear every cookie a case here can set — they outlive a render, and a leaked
 * consent choice would silently make a later "no consent" case assert nothing.
 */
function clearSessionCookie() {
  for (const name of ["qb_sid", "qb_asid", CONSENT.COOKIE_NAME]) {
    // biome-ignore lint/suspicious/noDocumentCookie: test fixture — document.cookie is the correct sync API here; the async CookieStore has no place in a jsdom setup helper (lib/session.ts carries the same ignore for the production write)
    document.cookie = `${name}=; path=/; Max-Age=0`;
  }
}

beforeEach(() => {
  calls.length = 0;
  setTracker({
    track: (event, payload, context) => {
      calls.push({ event, payload, context });
    },
  });
  clearSessionCookie();
});

const pageViews = () => calls.filter((c) => c.event === "page_view");

/**
 * The landing-page visit count.
 *
 * `page_view` sat in the TrackEvent union with NO call site anywhere in the app,
 * so we held no first-party count of arrivals — which makes cost-per-visit
 * incomputable against Meta spend, and makes a gate at the top of the funnel
 * permanently unjudgeable (a top-of-funnel gate is measured by exactly one
 * number: how many arrivals it turns away).
 */
describe("PageView", () => {
  it("records one landing-page visit, naming the trade served", () => {
    render(<PageView product="plumber" source="plumber-tax-calculator" />);

    expect(pageViews().length).toBe(1);
    expect(pageViews()[0]?.payload).toMatchObject({
      product: "plumber",
      source: "plumber-tax-calculator",
      town: undefined,
    });
  });

  it("names the town on a town variant, since that is a different landing page", () => {
    render(
      <PageView
        product="plumber"
        source="plumber-tax-calculator"
        town="newcastle"
      />,
    );

    expect(pageViews()[0]?.payload).toMatchObject({ town: "newcastle" });
  });

  it("records one visit per mount, not one per render", () => {
    // The guard this needs: an effect without one re-fires on every parent
    // re-render, and this event IS the denominator — inflating it silently
    // deflates every conversion rate computed against it.
    const { rerender } = render(
      <PageView product="plumber" source="plumber-tax-calculator" />,
    );
    rerender(<PageView product="plumber" source="plumber-tax-calculator" />);
    rerender(<PageView product="plumber" source="plumber-tax-calculator" />);

    expect(pageViews().length).toBe(1);
  });

  it("stores no cookie at all without analytics consent", () => {
    // This fires on a cold landing page, at the exact moment a visitor may be
    // about to reject analytics, so it must store nothing either way.
    render(<PageView product="plumber" source="plumber-tax-calculator" />);

    expect(document.cookie).not.toContain("qb_sid");
    expect(document.cookie).not.toContain("qb_asid");
    expect(pageViews()[0]?.payload).toMatchObject({ sessionKnown: false });
    // Still sends an id: events.session_id is NOT NULL and /api/events rejects a
    // POST without one. It is one-shot and stored nowhere.
    expect(pageViews()[0]?.context?.sessionId).toBeTruthy();
  });

  it("does NOT stitch the visit onto the functional qb_sid cookie", () => {
    // A returning subbie who captured a lead earlier holds `qb_sid`. That cookie
    // is strictly necessary for their statement upload — it is NOT consent to be
    // measured, so this visit must stay unstitched. Reusing it here is the exact
    // conflation the two-cookie split removes, and it would look identical to
    // consented traffic in the events table.
    // biome-ignore lint/suspicious/noDocumentCookie: test fixture — seeding the functional cookie is the point of this case
    document.cookie = "qb_sid=session-abc; path=/; SameSite=Lax";

    render(<PageView product="plumber" source="plumber-tax-calculator" />);

    expect(pageViews()[0]?.context?.sessionId).not.toBe("session-abc");
    expect(pageViews()[0]?.payload).toMatchObject({ sessionKnown: false });
  });

  it("stitches the visit once analytics consent is granted", () => {
    // biome-ignore lint/suspicious/noDocumentCookie: test fixture — seeding a stored consent choice
    document.cookie = `${CONSENT.COOKIE_NAME}=${encodeURIComponent(
      JSON.stringify({ v: CONSENT.VERSION, analytics_ads: true, ts: 0 }),
    )}; Path=/`;

    render(<PageView product="plumber" source="plumber-tax-calculator" />);

    expect(pageViews()[0]?.payload).toMatchObject({ sessionKnown: true });
    expect(document.cookie).toContain("qb_asid");
  });

  it("carries no figure — trade, town and the session flag only", () => {
    render(<PageView product="plumber" source="plumber-tax-calculator" />);

    expect(Object.keys(pageViews()[0]?.payload as object).sort()).toEqual([
      "product",
      "sessionKnown",
      "source",
      "town",
    ]);
  });
});
