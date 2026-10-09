import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchWhere, listProfiles } = vi.hoisted(() => ({
  fetchWhere: vi.fn(),
  listProfiles: vi.fn(),
}));

vi.mock("@/lib/admin/data", () => ({ fetchWhere }));
vi.mock("@/lib/admin/admins", () => ({ listProfiles }));

import { listLeadNotes } from "@/lib/admin/lead-workflow";

describe("listLeadNotes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchWhere.mockResolvedValue([
      {
        id: "note-1",
        body: "Called the lead",
        created_at: "2026-10-06T10:00:00Z",
        author_id: "admin-1",
      },
    ]);
    listProfiles.mockResolvedValue([
      { id: "admin-1", email: "alex@example.com", display_name: "Alex" },
    ]);
  });

  it("reads only columns present after the lead status migration", async () => {
    await expect(listLeadNotes("lead-1")).resolves.toEqual([
      {
        id: "note-1",
        body: "Called the lead",
        createdAt: "2026-10-06T10:00:00Z",
        authorId: "admin-1",
        authorName: "Alex",
      },
    ]);

    expect(fetchWhere).toHaveBeenCalledWith("lead_notes", "lead_id", "lead-1", {
      select: "id, body, created_at, author_id",
    });
  });
});
