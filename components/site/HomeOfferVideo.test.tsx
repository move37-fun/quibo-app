import { expect, it, vi } from "vitest";
import { OfferHeroMedia } from "./OfferHeroMedia";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/lib/marketing/offer-hero-video-store", () => ({
  loadOfferHeroVideo: load,
}));

import { HomeOfferVideo } from "./HomeOfferVideo";

it("uses the £99 setting and matching video on the classic calculator page", async () => {
  load.mockResolvedValue({ url: null, available: true });
  const section = await HomeOfferVideo();
  expect(load).toHaveBeenCalledWith("when_ready_99");
  const media = section.props.children[1].props.children;
  expect(media.type).toBe(OfferHeroMedia);
  expect(media.props.source).toEqual({
    kind: "local",
    src: "/videos/quibo-99-explainer-v3.mp4",
    poster: "/videos/quibo-99-explainer-v3-poster.jpg",
  });
});
