// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { PublishedRevision } from "@/lib/return-revisions/types";
import { RevisionVersionList } from "./RevisionVersionList";

afterEach(cleanup);
it("lists original and dated confirmed revisions with owned selectors", () => {
  render(
    <RevisionVersionList
      formHref="/dashboard/return?case=lead"
      selectedId="revision-2"
      published={
        [
          { id: "revision-1", version: 1, publishedAt: "2026-10-08T12:00:00Z" },
          { id: "revision-2", version: 2, publishedAt: "2026-10-09T12:00:00Z" },
        ] as PublishedRevision[]
      }
    />,
  );
  expect(
    screen.getByRole("link", { name: "Original" }).getAttribute("href"),
  ).toBe("/dashboard/return?case=lead");
  expect(
    screen.getByRole("link", { name: /Revision 1/ }).getAttribute("href"),
  ).toBe("/dashboard/return?case=lead&revision=revision-1");
  expect(
    screen
      .getByRole("link", { name: /Revision 2/ })
      .getAttribute("aria-current"),
  ).toBe("page");
});
