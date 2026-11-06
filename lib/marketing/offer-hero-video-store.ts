import "server-only";
import { parseOfferHeroVideo } from "@/lib/marketing/offer-hero-video";
import { getServiceSupabase } from "@/lib/supabase/server";

export async function loadOfferHeroVideo(): Promise<{
  url: string | null;
  available: boolean;
}> {
  const client = getServiceSupabase();
  if (!client) return { url: null, available: false };
  try {
    const { data, error } = await client
      .from("offer_hero_video")
      .select("url")
      .eq("id", true)
      .maybeSingle();
    if (error || !data) return { url: null, available: false };
    return {
      url: data.url ? (parseOfferHeroVideo(data.url)?.url ?? null) : null,
      available: true,
    };
  } catch {
    return { url: null, available: false };
  }
}

export async function saveOfferHeroVideo(
  url: string | null,
  actorId: string,
): Promise<boolean> {
  const client = getServiceSupabase();
  if (!client || (url !== null && !parseOfferHeroVideo(url))) return false;
  try {
    const { error } = await client.from("offer_hero_video").upsert({
      id: true,
      url,
      updated_at: new Date().toISOString(),
      updated_by: actorId,
    });
    return !error;
  } catch {
    return false;
  }
}
