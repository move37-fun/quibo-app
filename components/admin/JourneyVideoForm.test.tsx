// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { JourneyVideoForm } from "./JourneyVideoForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("previews the proposed URL and saves the same video", async () => {
  const fetch = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          ok: true,
          url: "https://www.youtube.com/watch?v=abcdefghijk",
        }),
      ),
  );
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  render(
    <JourneyVideoForm initialUrl="https://youtu.be/4TYv2PhG89A" available />,
  );
  expect(document.querySelector("iframe")).toBeNull();
  fireEvent.change(screen.getByLabelText("Video URL"), {
    target: { value: "https://youtu.be/abcdefghijk" },
  });
  await user.click(screen.getByRole("button", { name: "Preview video" }));
  expect(
    screen.getByTitle("Quibo video walkthrough").getAttribute("src"),
  ).toContain("/embed/abcdefghijk?");
  await user.click(screen.getByRole("button", { name: "Save video" }));
  await screen.findByText(
    "Video saved. Customers will see it the next time they open the walkthrough.",
  );
  expect(fetch).toHaveBeenCalledWith(
    "/api/admin/journey-video",
    expect.objectContaining({
      method: "PUT",
      body: JSON.stringify({
        url: "https://www.youtube.com/watch?v=abcdefghijk",
      }),
    }),
  );
});

it("keeps invalid URLs out of the player and out of the save request", async () => {
  render(
    <JourneyVideoForm initialUrl="https://youtu.be/4TYv2PhG89A" available />,
  );
  fireEvent.change(screen.getByLabelText("Video URL"), {
    target: { value: "https://evil.test/embed" },
  });
  expect(
    (screen.getByRole("button", { name: "Save video" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "Preview video" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(document.querySelector("iframe")).toBeNull();
});

it("shows a save failure without claiming the replacement is live", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: "The video could not be saved." }),
          { status: 503 },
        ),
    ),
  );
  render(
    <JourneyVideoForm initialUrl="https://youtu.be/4TYv2PhG89A" available />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Save video" }));
  await screen.findByRole("alert");
  await waitFor(() => expect(screen.queryByText(/Video saved/)).toBeNull());
});
