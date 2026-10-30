import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rows: [] as { message_id: string; first_clicked_at: string | null }[],
  queried: [] as string[],
}));
vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({
    from: (table: string) => {
      if (table !== "whatsapp_tracked_links") throw new Error("wrong table");
      return {
        select: () => ({
          in: async (_field: string, ids: string[]) => {
            h.queried.push(...ids);
            return { data: h.rows, error: null };
          },
        }),
      };
    },
  }),
}));

import { loadClickStatuses } from "./click-status";

beforeEach(() => {
  h.rows = [];
  h.queried = [];
});

it("distinguishes untracked, sent-but-unclicked, and clicked messages", async () => {
  h.rows = [
    { message_id: "new", first_clicked_at: null },
    { message_id: "clicked", first_clicked_at: "2026-10-30T12:00:00Z" },
    { message_id: "clicked", first_clicked_at: "2026-10-30T13:00:00Z" },
  ];
  const statuses = await loadClickStatuses([
    { id: "old", direction: "outbound", channel: "whatsapp" },
    { id: "new", direction: "outbound", channel: "whatsapp" },
    { id: "clicked", direction: "outbound", channel: "whatsapp" },
    { id: "sms", direction: "outbound", channel: "sms" },
  ]);
  expect(statuses.old).toEqual({ status: "not_tracked", firstClickedAt: null });
  expect(statuses.new).toEqual({
    status: "no_click_recorded",
    firstClickedAt: null,
  });
  expect(statuses.clicked).toEqual({
    status: "click_recorded",
    firstClickedAt: "2026-10-30T12:00:00Z",
  });
  expect(statuses.sms).toBeUndefined();
  expect(h.queried).toEqual(["old", "new", "clicked"]);
});
