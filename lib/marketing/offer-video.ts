import { parseOfferHeroVideo } from "@/lib/marketing/offer-hero-video";

export type MarketingOffer = "upfront_49" | "when_ready_99" | "guided_149";

export type OfferVideoSource =
  | { kind: "local"; src: string; poster: string }
  | { kind: "external"; url: string; embedUrl: string };

const LOCAL_VIDEO: Record<MarketingOffer, string> = {
  upfront_49: "/videos/quibo-49-explainer-v5.mp4",
  when_ready_99: "/videos/quibo-99-explainer-v3.mp4",
  guided_149: "/videos/quibo-149-explainer-v4.mp4",
};

const LOCAL_POSTER: Record<MarketingOffer, string> = {
  upfront_49: "/videos/quibo-49-explainer-v5-poster.jpg",
  when_ready_99: "/videos/quibo-99-explainer-v3-poster.jpg",
  guided_149: "/videos/quibo-149-explainer-v4-poster.jpg",
};

export function isMarketingOffer(value: unknown): value is MarketingOffer {
  return (
    value === "upfront_49" ||
    value === "when_ready_99" ||
    value === "guided_149"
  );
}

export function offerVideoSource(
  offer: MarketingOffer,
  overrideUrl: string | null,
): OfferVideoSource {
  const external = parseOfferHeroVideo(overrideUrl);
  if (external)
    return {
      kind: "external",
      url: external.url,
      embedUrl: external.embedUrl,
    };
  return {
    kind: "local",
    src: LOCAL_VIDEO[offer],
    poster: LOCAL_POSTER[offer],
  };
}
