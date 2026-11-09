// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { OfferHeroMedia } from "./OfferHeroMedia";

afterEach(cleanup);

it("keeps the image placeholder when no URL is configured", () => {
  render(<OfferHeroMedia url={null} />);
  expect(screen.getByText("Video coming soon")).toBeTruthy();
  expect(
    screen.queryByTitle("See how Quibo gets your return ready"),
  ).toBeNull();
});

it("loads a YouTube player only after the visitor clicks", () => {
  render(<OfferHeroMedia url="https://youtu.be/4TYv2PhG89A" />);
  expect(
    screen.queryByTitle("See how Quibo gets your return ready"),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Play the Quibo offer video" }),
  );
  const iframe = screen.getByTitle("See how Quibo gets your return ready");
  expect(iframe.getAttribute("src")).toContain(
    "youtube-nocookie.com/embed/4TYv2PhG89A",
  );
  expect(iframe.getAttribute("referrerpolicy")).toBe("strict-origin");
});

it("shows a matching still, then starts the MP4 with controls and captions", () => {
  render(
    <OfferHeroMedia
      source={{
        kind: "local",
        src: "/videos/quibo-99-explainer-v3.mp4",
        poster: "/videos/quibo-99-explainer-v3-poster.jpg",
      }}
      label="Watch the £99 Quibo offer video"
    />,
  );
  const button = screen.getByRole("button", {
    name: "Watch the £99 Quibo offer video",
  });
  expect(button.querySelector("img")?.getAttribute("src")).toContain(
    "quibo-99-explainer-v3-poster.jpg",
  );
  expect(
    screen.queryByLabelText("Watch the £99 Quibo offer video", {
      selector: "video",
    }),
  ).toBeNull();
  fireEvent.click(button);
  const video = screen.getByLabelText("Watch the £99 Quibo offer video", {
    selector: "video",
  });
  expect(video.tagName).toBe("VIDEO");
  expect(video.getAttribute("src")).toBe("/videos/quibo-99-explainer-v3.mp4");
  expect(video.getAttribute("controls")).not.toBeNull();
  expect(video.getAttribute("preload")).toBe("none");
  expect(video.getAttribute("poster")).toBe(
    "/videos/quibo-99-explainer-v3-poster.jpg",
  );
  expect(video.getAttribute("autoplay")).not.toBeNull();
  const captions = video.querySelector('track[kind="captions"]');
  expect(captions?.getAttribute("src")).toBe(
    "/videos/quibo-99-explainer-v3.vtt",
  );
  expect(captions?.hasAttribute("default")).toBe(false);
});
