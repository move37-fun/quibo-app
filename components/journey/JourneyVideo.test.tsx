// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";

// Preserve the restoration contract while the customer launch flag is closed.
vi.mock("@/config/journey-video", () => ({
  CUSTOMER_JOURNEY_VIDEO_ENABLED: true,
}));

import {
  JourneyVideoProvider,
  JourneyVideoTrigger,
  useJourneyVideo,
} from "./JourneyVideo";

function UploadProbe() {
  const video = useJourneyVideo();
  return (
    <button type="button" onClick={() => video?.afterUpload()}>
      Upload succeeded
    </button>
  );
}

function Experience({ caseId = "case-one" }: { caseId?: string }) {
  return (
    <JourneyVideoProvider caseId={caseId}>
      <JourneyVideoTrigger />
      <UploadProbe />
    </JourneyVideoProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ url: "https://youtu.be/4TYv2PhG89A" })),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("loads no third-party player before opening, then embeds without the private path", async () => {
  render(<Experience />);
  expect(document.querySelector("iframe")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Watch the walkthrough" }),
  );
  const frame = await screen.findByTitle("Quibo video walkthrough");
  expect(frame.getAttribute("src")).toBe(
    "https://www.youtube-nocookie.com/embed/4TYv2PhG89A?autoplay=1&playsinline=1&rel=0",
  );
  expect(frame.getAttribute("referrerpolicy")).toBe("strict-origin");
});

it("opens once after upload, stops on dismissal and can always be reopened", async () => {
  const user = userEvent.setup();
  const { unmount } = render(<Experience />);
  fireEvent.click(screen.getByRole("button", { name: "Upload succeeded" }));
  await screen.findByTitle("Quibo video walkthrough");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.querySelector("iframe")).toBeNull());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Upload succeeded" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  unmount();
  render(<Experience />);
  fireEvent.click(screen.getByRole("button", { name: "Upload succeeded" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Watch the walkthrough" }),
  );
  await screen.findByTitle("Quibo video walkthrough");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Watch the walkthrough" }),
  );
});

it("does not carry dismissal to a different case", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<Experience />);
  fireEvent.click(screen.getByRole("button", { name: "Upload succeeded" }));
  await screen.findByTitle("Quibo video walkthrough");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  rerender(<Experience caseId="case-two" />);
  fireEvent.click(screen.getByRole("button", { name: "Upload succeeded" }));
  await screen.findByTitle("Quibo video walkthrough");
});

it("keeps the dialog dismissible after a load failure and retries on reopen", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(
        new Response(JSON.stringify({ url: "https://youtu.be/4TYv2PhG89A" })),
      ),
  );
  const user = userEvent.setup();
  render(<Experience />);
  await user.click(
    screen.getByRole("button", { name: "Watch the walkthrough" }),
  );
  await screen.findByRole("alert");
  await user.keyboard("{Escape}");
  await user.click(
    screen.getByRole("button", { name: "Watch the walkthrough" }),
  );
  await screen.findByTitle("Quibo video walkthrough");
});
