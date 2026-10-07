import { beforeEach, expect, it, vi } from "vitest";
import { listCisFiles } from "./files";

const { manifest, list } = vi.hoisted(() => ({
  manifest: vi.fn(),
  list: vi.fn(),
}));
vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: manifest,
    };
    return { from: () => query, storage: { from: () => ({ list }) } };
  },
}));

beforeEach(() => {
  manifest.mockReset();
  list.mockReset();
});

it("preserves CIS manifest size and type without exposing unrelated metadata", async () => {
  manifest.mockResolvedValue({
    data: {
      files: [
        {
          name: "cis.pdf",
          path: "lead/token/cis.pdf",
          size: 2048,
          type: "application/pdf",
          sha256: "private-hash",
        },
      ],
    },
    error: null,
  });
  expect(await listCisFiles("lead", "token")).toEqual([
    {
      name: "cis.pdf",
      path: "lead/token/cis.pdf",
      size: 2048,
      type: "application/pdf",
    },
  ]);
  expect(list).not.toHaveBeenCalled();
});

it("reads legacy CIS file sizes and types from storage metadata", async () => {
  manifest.mockResolvedValue({ data: { files: [] }, error: null });
  list.mockResolvedValue({
    data: [
      {
        id: "file-1",
        name: "cis.pdf",
        metadata: { size: 4096, mimetype: "application/pdf" },
      },
      { id: null, name: "folder", metadata: null },
    ],
    error: null,
  });
  expect(await listCisFiles("lead", "token")).toEqual([
    {
      name: "cis.pdf",
      path: "lead/token/cis.pdf",
      size: 4096,
      type: "application/pdf",
    },
  ]);
  expect(list).toHaveBeenCalledWith("lead/token", { limit: 100 });
});

it("does not fall back to storage when an empty manifest is locked", async () => {
  manifest.mockResolvedValue({
    data: { files: [], manifest_locked: true },
    error: null,
  });
  expect(await listCisFiles("lead", "token")).toEqual([]);
  expect(list).not.toHaveBeenCalled();
});

it("keeps missing sizes unknown and retains zero-byte metadata", async () => {
  manifest.mockResolvedValue({
    data: {
      files: [
        { name: "empty.pdf", path: "empty", size: 0, type: "application/pdf" },
        { name: "old.pdf", path: "old" },
      ],
    },
    error: null,
  });
  const files = await listCisFiles("lead", "token");
  expect(files[0].size).toBe(0);
  expect(files[1].size).toBeUndefined();
});
