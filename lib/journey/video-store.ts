import "server-only";
import {
  DEFAULT_JOURNEY_VIDEO_URL,
  parseJourneyVideo,
} from "@/lib/journey/video";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Customer reads remain compatible before the migration; admin saves fail closed. */
export async function loadJourneyVideo(): Promise<{
  url: string;
  available: boolean;
}> {
  const fallback = { url: DEFAULT_JOURNEY_VIDEO_URL, available: false };
  const client = getServiceSupabase();
  if (!client) return fallback;
  try {
    const { data, error } = await client
      .from("journey_video")
      .select("url")
      .eq("id", true)
      .maybeSingle();
    if (error || !data) return fallback;
    const video = parseJourneyVideo(data.url);
    return video ? { url: video.url, available: true } : fallback;
  } catch {
    return fallback;
  }
}

/** Persist one validated URL. No media is downloaded or uploaded to Storage. */
export async function saveJourneyVideo(
  url: string,
  actorId: string,
): Promise<boolean> {
  const client = getServiceSupabase();
  const video = parseJourneyVideo(url);
  if (!client || !video) return false;
  try {
    const { error } = await client.from("journey_video").upsert({
      id: true,
      url: video.url,
      updated_at: new Date().toISOString(),
      updated_by: actorId,
    });
    return !error;
  } catch {
    return false;
  }
}
