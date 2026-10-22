// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import {
  JourneyVideoProvider,
  JourneyVideoTrigger,
  useJourneyVideo,
} from "./JourneyVideo";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function UploadProbe() {
  const video = useJourneyVideo();
  return (
    <button type="button" onClick={() => video?.afterUpload()}>
      Upload succeeded
    </button>
  );
}

it("hides the customer trigger and automatic dialog without requesting the video", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(
    <JourneyVideoProvider caseId="launch-case">
      <JourneyVideoTrigger />
      <UploadProbe />
    </JourneyVideoProvider>,
  );

  expect(
    screen.queryByRole("button", { name: "Watch the walkthrough" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Upload succeeded" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.querySelector("iframe")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
