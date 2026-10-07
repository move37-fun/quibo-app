// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import LeadDetailTabs from "@/components/admin/LeadDetailTabs";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

afterEach(cleanup);

function tabContents(activeTab: string) {
  return (
    <LeadDetailTabs activeTab={activeTab}>
      <TabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="answers">Answers</TabsTrigger>
      </TabsList>
      <TabsContent value="overview">Overview content</TabsContent>
      <TabsContent value="answers">Answers content</TabsContent>
    </LeadDetailTabs>
  );
}

describe("LeadDetailTabs", () => {
  it("switches to the tab selected by a changed URL query", async () => {
    const view = render(tabContents("overview"));
    expect(
      screen
        .getByRole("tab", { name: "Overview" })
        .getAttribute("aria-selected"),
    ).toBe("true");

    view.rerender(tabContents("answers"));

    await waitFor(() => {
      expect(
        screen
          .getByRole("tab", { name: "Answers" })
          .getAttribute("aria-selected"),
      ).toBe("true");
    });
  });

  it("updates the URL when a different tab is selected", () => {
    window.history.replaceState(
      {},
      "",
      "/admin/leads/lead-1?tab=activity#submission-1",
    );
    render(tabContents("answers"));

    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));

    expect(window.location.pathname).toBe("/admin/leads/lead-1");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
    expect(
      screen
        .getByRole("tab", { name: "Overview" })
        .getAttribute("aria-selected"),
    ).toBe("true");
  });
});
