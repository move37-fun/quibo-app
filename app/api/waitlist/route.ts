import { NextResponse } from "next/server";
import {
  waitlistHomepageEnabled,
  waitlistSignupClosed,
} from "@/config/waitlist";
import { readEnv } from "@/lib/env";
import {
  recordWaitlistJoined,
  sendMetaLead,
  trackingForRequest,
} from "@/lib/waitlist/analytics";
import { enrollWaitlist, parseWaitlistRequest } from "@/lib/waitlist/enroll";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  if (!waitlistHomepageEnabled() || waitlistSignupClosed()) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Check your details." },
      { status: 400 },
    );
  }
  const input = parseWaitlistRequest(raw);
  if (!input)
    return NextResponse.json(
      { ok: false, error: "Check your details." },
      { status: 400 },
    );
  try {
    const result = await enrollWaitlist(input);
    if (!result.leadId)
      return NextResponse.json(
        { ok: false, error: "Please try again." },
        { status: 503 },
      );
    if (result.newMembership) {
      const tracking = trackingForRequest(request);
      try {
        await recordWaitlistJoined({
          leadId: result.leadId,
          consentAnalytics: tracking.consentAnalytics,
          sessionId: tracking.sessionId,
        });
      } catch {
        console.error("[waitlist] conversion event failed");
      }
      const base = readEnv("BASE_URL");
      if (
        tracking.consentAnalytics &&
        tracking.fbp &&
        base?.startsWith("https://")
      ) {
        await sendMetaLead({
          fbp: tracking.fbp,
          sourceUrl: `${base.replace(/\/$/, "")}/`,
        });
      }
    }
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch {
    return NextResponse.json(
      { ok: false, error: "Please try again." },
      { status: 503 },
    );
  }
}
