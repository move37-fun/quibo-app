import "server-only";
import { parseOfferHeroVideo } from "@/lib/marketing/offer-hero-video";
import type { MarketingOffer } from "@/lib/marketing/offer-video";
import { getServiceSupabase } from "@/lib/supabase/server";

export async function loadOfferHeroVideo(offer: MarketingOffer): Promise<{
  url: string | null;
  available: boolean;
}> {
  const client = getServiceSupabase();
  if (!client) return { url: null, available: false };
  try {
    const { data, error } = await client
      .from("offer_hero_videos")
      .select("url")
      .eq("offer", offer)
      .maybeSingle();
    if (error) return { url: null, available: false };
    if (!data) return { url: null, available: true };
    return {
      url: data.url ? (parseOfferHeroVideo(data.url)?.url ?? null) : null,
      available: true,
    };
  } catch {
    return { url: null, available: false };
  }
}

export async function saveOfferHeroVideo(
  offer: MarketingOffer,
  url: string | null,
  actorId: string,
): Promise<boolean> {
  const client = getServiceSupabase();
  if (!client || (url !== null && !parseOfferHeroVideo(url))) return false;
  try {
    const { error } = await client.from("offer_hero_videos").upsert({
      offer,
      url,
      updated_at: new Date().toISOString(),
      updated_by: actorId,
    });
    return !error;
  } catch {
    return false;
  }
}
