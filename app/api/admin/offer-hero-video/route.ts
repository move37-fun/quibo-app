import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { parseOfferHeroVideo } from "@/lib/marketing/offer-hero-video";
import { saveOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";

export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const body = await request.json().catch(() => null);
  const url = body?.url;
  const video = url === null ? null : parseOfferHeroVideo(url);
  if (url !== null && !video)
    return NextResponse.json(
      { error: "Enter a valid YouTube or Vimeo video URL." },
      { status: 400 },
    );
  const normalizedUrl = video?.url ?? null;
  if (!(await saveOfferHeroVideo(normalizedUrl, gate.session.profile.id)))
    return NextResponse.json(
      { error: "The offer video could not be saved. Please try again." },
      { status: 503 },
    );
  await logAdminAction({
    action: "offer_hero_video_updated",
    actor: gate.session.profile,
    subjectType: "table",
    subjectId: "offer_hero_video",
    metadata: { provider: video?.provider ?? null },
  });
  return NextResponse.json({ ok: true, url: normalizedUrl });
}
