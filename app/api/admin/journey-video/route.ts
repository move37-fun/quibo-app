import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { parseJourneyVideo } from "@/lib/journey/video";
import { saveJourneyVideo } from "@/lib/journey/video-store";

export const dynamic = "force-dynamic";

/** Replace the single walkthrough using the same staff gate as other admin writes. */
export async function PUT(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const body = await request.json().catch(() => null);
  const video = parseJourneyVideo(body?.url);
  if (!video)
    return NextResponse.json(
      { error: "Enter a valid YouTube, OneDrive or Vimeo video URL." },
      { status: 400 },
    );
  if (!(await saveJourneyVideo(video.url, gate.session.profile.id))) {
    return NextResponse.json(
      { error: "The video could not be saved. Please try again." },
      { status: 503 },
    );
  }
  // Like other non-credential settings, the successful update survives an audit outage.
  await logAdminAction({
    action: "journey_video_updated",
    actor: gate.session.profile,
    subjectType: "table",
    subjectId: "journey_video",
    metadata: { provider: video.provider },
  });
  return NextResponse.json({ ok: true, url: video.url });
}
