// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({ default: () => <div data-testid="poster" /> }));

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
});
