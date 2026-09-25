import { CONSENT } from "@/config/consent";
import { readEnv } from "@/lib/env";
import { type EventStore, getEventStore } from "@/lib/events/store";

const NO_SESSION = "server:waitlist-join";

function cookie(request: Request, name: string): string | undefined {
  const entry = request.headers
    .get("cookie")
    ?.split(";")
    .find((part) => part.trim().startsWith(`${name}=`));
  return entry?.trim().slice(name.length + 1);
}

export function validFbp(value: unknown): value is string {
  return typeof value === "string" && /^fb\.1\.\d{1,20}\.\d{1,30}$/.test(value);
}

export function trackingForRequest(request: Request): {
  consentAnalytics: boolean;
  fbp?: string;
  sessionId: string;
} {
  let consentAnalytics = false;
  try {
    const raw = cookie(request, CONSENT.COOKIE_NAME);
    if (raw) {
      const parsed = JSON.parse(decodeURIComponent(raw)) as {
        v?: unknown;
        analytics_ads?: unknown;
      };
      consentAnalytics =
        parsed.v === CONSENT.VERSION && parsed.analytics_ads === true;
    }
  } catch {
    // Missing or malformed consent is a refusal for advertising measurement.
  }
  const rawFbp = cookie(request, "_fbp");
  const rawSession = cookie(request, "qb_asid");
  return {
    consentAnalytics,
    fbp: consentAnalytics && validFbp(rawFbp) ? rawFbp : undefined,
    sessionId:
      consentAnalytics &&
      rawSession &&
      /^[A-Za-z0-9_-]{1,120}$/.test(rawSession)
        ? rawSession
        : NO_SESSION,
  };
}

export async function recordWaitlistJoined(
  input: { leadId: string; consentAnalytics: boolean; sessionId: string },
  store: Pick<EventStore, "save"> = getEventStore(),
): Promise<void> {
  const result = await store.save({
    type: "waitlist_joined",
    leadId: input.leadId,
    sessionId: input.sessionId,
    payload: {
      consentAnalytics: input.consentAnalytics,
      sessionKnown: input.sessionId !== NO_SESSION,
    },
  });
  if (!result.ok)
    console.error("[waitlist] conversion event could not be stored");
}

export async function sendMetaLead(
  input: { fbp: string; sourceUrl: string },
  deps: {
    fetcher?: typeof fetch;
    pixelId?: string | null;
    accessToken?: string | null;
  } = {},
): Promise<void> {
  const pixelId =
    deps.pixelId === undefined ? readEnv("META_PIXEL_ID") : deps.pixelId;
  const accessToken =
    deps.accessToken === undefined
      ? readEnv("META_CAPI_ACCESS_TOKEN")
      : deps.accessToken;
  if (
    !pixelId ||
    !/^\d+$/.test(pixelId) ||
    !accessToken ||
    !validFbp(input.fbp)
  )
    return;
  const data = [
    {
      event_name: "Lead",
      event_time: Math.floor(Date.now() / 1000),
      action_source: "website",
      event_source_url: input.sourceUrl,
      user_data: { fbp: input.fbp },
    },
  ];
  try {
    const response = await (deps.fetcher ?? fetch)(
      `https://graph.facebook.com/v26.0/${pixelId}/events`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          access_token: accessToken,
          data: JSON.stringify(data),
        }),
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!response.ok)
      console.error("[waitlist] Meta conversion was not accepted");
  } catch {
    console.error("[waitlist] Meta conversion request failed");
  }
}
