import { expect, it } from "vitest";
import { offerVideoSource } from "./offer-video";

it.each([
  ["upfront_49", "/videos/quibo-49-explainer-v5"],
  ["when_ready_99", "/videos/quibo-99-explainer-v3"],
  ["guided_149", "/videos/quibo-149-explainer-v4"],
] as const)("uses a still from the matching video for %s", (offer, base) => {
  expect(offerVideoSource(offer, null)).toEqual({
    kind: "local",
    src: `${base}.mp4`,
    poster: `${base}-poster.jpg`,
  });
});

it("uses an approved external override for only the requested offer", () => {
  expect(
    offerVideoSource("upfront_49", "https://youtu.be/4TYv2PhG89A"),
  ).toEqual({
    kind: "external",
    url: "https://www.youtube.com/watch?v=4TYv2PhG89A",
    embedUrl:
      "https://www.youtube-nocookie.com/embed/4TYv2PhG89A?autoplay=1&playsinline=1&rel=0",
  });
  expect(offerVideoSource("guided_149", null)).toEqual({
    kind: "local",
    src: "/videos/quibo-149-explainer-v4.mp4",
    poster: "/videos/quibo-149-explainer-v4-poster.jpg",
  });
});

it("falls back to the local video for an invalid override", () => {
  expect(offerVideoSource("when_ready_99", "https://evil.test/x")).toEqual({
    kind: "local",
    src: "/videos/quibo-99-explainer-v3.mp4",
    poster: "/videos/quibo-99-explainer-v3-poster.jpg",
  });
});
