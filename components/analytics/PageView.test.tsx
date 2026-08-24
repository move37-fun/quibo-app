// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  setTracker,
  type TrackContext,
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
  context?: TrackContext;
}

const calls: Call[] = [];

/** Clear `qb_sid` between cases — it is a cookie, so it outlives a render. */
function clearSessionCookie() {
  // biome-ignore lint/suspicious/noDocumentCookie: test fixture — document.cookie is the correct sync API here; the async CookieStore has no place in a jsdom setup helper (lib/session.ts carries the same ignore for the production write)
  document.cookie = "qb_sid=; path=/; Max-Age=0";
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

  it("NEVER mints the qb_sid analytics cookie", () => {
    // The whole reason this uses resolveEventSessionId and not
    // getOrCreateSessionId. This fires on a cold landing page, where there is no
    // flow to carry state across and so no "strictly necessary" argument — and it
    // fires at the exact moment a visitor may be about to reject analytics.
    render(<PageView product="plumber" source="plumber-tax-calculator" />);

    expect(document.cookie).not.toContain("qb_sid");
    expect(pageViews()[0]?.payload).toMatchObject({ sessionKnown: false });
    // Still sends an id: events.session_id is NOT NULL and /api/events rejects a
    // POST without one. It is one-shot and stored nowhere.
    expect(pageViews()[0]?.context?.sessionId).toBeTruthy();
  });

  it("reuses the real session when the calculator has already minted one", () => {
    // Then the row DOES join to the rest of that visitor's funnel, and
    // sessionKnown says so — the flag travels with the id so the two can never
    // disagree.
    // biome-ignore lint/suspicious/noDocumentCookie: test fixture — seeding the real cookie is the point of this case; it proves the id is REUSED rather than re-minted
    document.cookie = "qb_sid=session-abc; path=/; SameSite=Lax";

    render(<PageView product="plumber" source="plumber-tax-calculator" />);

    expect(pageViews()[0]?.context?.sessionId).toBe("session-abc");
    expect(pageViews()[0]?.payload).toMatchObject({ sessionKnown: true });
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
