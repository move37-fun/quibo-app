import { NextResponse } from "next/server";
import {
  waitlistHomepageEnabled,
  waitlistSignupClosed,
} from "@/config/waitlist";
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
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch {
    return NextResponse.json(
      { ok: false, error: "Please try again." },
      { status: 503 },
    );
  }
}
