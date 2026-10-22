import { NextResponse } from "next/server";
import { CUSTOMER_JOURNEY_VIDEO_ENABLED } from "@/config/journey-video";
import { loadJourneyVideo } from "@/lib/journey/video-store";

export const dynamic = "force-dynamic";

/** Public content only. This read accepts and exposes no case credentials. */
export async function GET() {
  // Hide the public URL as well as the customer controls during the launch pause.
  if (!CUSTOMER_JOURNEY_VIDEO_ENABLED)
    return new NextResponse(null, {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  const { url } = await loadJourneyVideo();
  return NextResponse.json(
    { url },
    { headers: { "Cache-Control": "no-store" } },
  );
}
