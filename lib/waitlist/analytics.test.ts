import { afterEach, describe, expect, it, vi } from "vitest";
import { CONSENT } from "@/config/consent";
import {
  recordWaitlistJoined,
  sendMetaLead,
  trackingForRequest,
  validFbp,
} from "./analytics";

afterEach(() => vi.unstubAllGlobals());

describe("waitlist conversion measurement", () => {
  it("uses the server-visible consent cookie, never a body claim", () => {
    const consent = encodeURIComponent(
      JSON.stringify({
        v: CONSENT.VERSION,
        analytics_ads: true,
        ts: Date.now(),
      }),
    );
    const request = new Request("https://quibo.co.uk/api/waitlist", {
      headers: {
        cookie: `quibo_consent=${consent}; _fbp=fb.1.123.456; qb_asid=session-1`,
      },
    });
    expect(trackingForRequest(request)).toEqual({
      consentAnalytics: true,
      fbp: "fb.1.123.456",
      sessionId: "session-1",
    });
    expect(
      trackingForRequest(
        new Request("https://quibo.co.uk/api/waitlist", {
          headers: { cookie: "_fbp=fb.1.123.456" },
        }),
      ),
    ).toMatchObject({ consentAnalytics: false, fbp: undefined });
  });

  it("rejects malformed browser ids", () => {
    expect(validFbp("fb.1.123.456")).toBe(true);
    expect(validFbp("fb.1.123.456;evil=1")).toBe(false);
    expect(validFbp("anything else")).toBe(false);
  });

  it("records one first-party conversion with consent coverage and no contact data", async () => {
    const save = vi.fn().mockResolvedValue({ ok: true });
    await recordWaitlistJoined(
      {
        leadId: "lead-1",
        consentAnalytics: false,
        sessionId: "server:waitlist-join",
      },
      { save },
    );
    expect(save).toHaveBeenCalledWith({
      type: "waitlist_joined",
      leadId: "lead-1",
      sessionId: "server:waitlist-join",
      payload: { consentAnalytics: false, sessionKnown: false },
    });
  });

  it("sends only a bare Meta Lead when consent, fbp, pixel and token exist", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    await sendMetaLead(
      { fbp: "fb.1.123.456", sourceUrl: "https://quibo.co.uk/" },
      {
        fetcher: fetchMock as typeof fetch,
        pixelId: "12345",
        accessToken: "secret",
      },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v26.0/12345/events");
    const body = new URLSearchParams(init.body);
    const data = JSON.parse(body.get("data") ?? "[]");
    expect(data[0]).toMatchObject({
      event_name: "Lead",
      action_source: "website",
      event_source_url: "https://quibo.co.uk/",
      user_data: { fbp: "fb.1.123.456" },
    });
    expect(JSON.stringify(data)).not.toMatch(
      /sam@example|07700|3000|estimate|token/i,
    );
    expect(body.get("access_token")).toBe("secret");
  });

  it("skips Meta if credentials are missing", async () => {
    const fetchMock = vi.fn();
    await sendMetaLead(
      { fbp: "fb.1.123.456", sourceUrl: "https://quibo.co.uk/" },
      { fetcher: fetchMock as typeof fetch, pixelId: null, accessToken: null },
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
