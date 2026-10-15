import { NextResponse } from "next/server";
import { loadJourneyVideo } from "@/lib/journey/video-store";

export const dynamic = "force-dynamic";

/** Public content only. This read accepts and exposes no case credentials. */
export async function GET() {
  const { url } = await loadJourneyVideo();
  return NextResponse.json(
    { url },
    { headers: { "Cache-Control": "no-store" } },
  );
}
