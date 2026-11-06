import { type JourneyVideo, parseJourneyVideo } from "@/lib/journey/video";

/** Offer pages accept only public YouTube and Vimeo players. */
export function parseOfferHeroVideo(value: unknown): JourneyVideo | null {
  const video = parseJourneyVideo(value);
  return video && video.provider !== "OneDrive" ? video : null;
}
