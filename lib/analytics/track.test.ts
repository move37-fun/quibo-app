// @vitest-environment jsdom

/**
 * `track()` is the ONE door an analytics session id reaches an event through.
 *
 * Call sites used to pass their own `sessionId`, which is what let the
 * calculator hold a mount-time id and stamp it on every event regardless of
 * consent. Resolving it here instead means a call site cannot supply a
 * non-consented identifier even by accident, and `sessionKnown` is derived from
 * the same resolution that produced the id, so the two can never disagree.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONSENT } from "@/config/consent";
import {
  setTracker,
  type TrackContext,
  type TrackPayload,
  track,
} from "./track";

interface Recorded {
  event: string;
  payload?: TrackPayload;
  context?: TrackContext & { sessionId?: string };
}

const recorded: Recorded[] = [];

function clearCookies() {
  for (const entry of document.cookie.split("; ")) {
    const name = entry.split("=")[0];
    if (!name) continue;
    // biome-ignore lint/suspicious/noDocumentCookie: test teardown needs raw cookie access
    document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
}

function grantAnalytics() {
  const value = { v: CONSENT.VERSION, analytics_ads: true, ts: 0 };
  // biome-ignore lint/suspicious/noDocumentCookie: test needs raw cookie access
  document.cookie = `${CONSENT.COOKIE_NAME}=${encodeURIComponent(
    JSON.stringify(value),
  )}; Path=/`;
}

beforeEach(() => {
  recorded.length = 0;
  clearCookies();
  setTracker({
    track: (event, payload, context) => {
      recorded.push({ event, payload, context });
    },
  });
});

afterEach(clearCookies);

describe("track", () => {
  it("resolves an unstitched session id when analytics consent is absent", () => {
    track("calc_done", { product: "plumber" });

    const [row] = recorded;
    expect(row.context?.sessionId).toBeTruthy();
    expect(row.payload?.sessionKnown).toBe(false);
    // Nothing was stored to get that id.
    expect(document.cookie).not.toContain("qb_asid");
  });

  it("gives consecutive events unjoinable ids while consent is absent", () => {
    track("calc_done", {});
    track("lead_captured", {});

    expect(recorded[0].context?.sessionId).not.toBe(
      recorded[1].context?.sessionId,
    );
  });

  it("stitches events under one id once analytics consent is granted", () => {
    grantAnalytics();

    track("calc_done", {});
    track("lead_captured", {});

    expect(recorded[0].context?.sessionId).toBe(recorded[1].context?.sessionId);
    expect(recorded[0].payload?.sessionKnown).toBe(true);
  });

  it("passes the lead id through untouched", () => {
    track("lead_captured", {}, { leadId: "lead-123" });

    expect(recorded[0].context?.leadId).toBe("lead-123");
  });

  it("always reports sessionKnown, even for an empty payload", () => {
    // An analyst reading these rows must never have to guess whether an id is
    // joinable; a missing flag would read as "joinable" by omission.
    track("page_view");

    expect(recorded[0].payload?.sessionKnown).toBe(false);
  });
});
