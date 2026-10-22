import { Children, isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/lib/admin/documents", () => ({ loadAdminDocuments: h.load }));
vi.mock("@/components/admin/DocumentsView", () => ({
  loadDocumentBatches: async () => [],
}));

import Page from "./page";

it("loads the default ten documents and passes filters and pagination to the client footer", async () => {
  h.load.mockResolvedValue({ rows: [], total: 120 });
  const page = await Page({
    searchParams: Promise.resolve({
      q: "Fixture lead",
      type: "credit_card",
      sort: "name:asc",
      page: "2",
    }),
  });
  expect(h.load).toHaveBeenCalledWith({
    search: "Fixture lead",
    type: "credit_card",
    sort: "name",
    ascending: true,
    offset: 10,
    limit: 10,
  });
  const children = Children.toArray(
    (page as { props: { children: ReactNode } }).props.children,
  );
  const table = children.find(
    (child) =>
      isValidElement<{ serverPagination?: unknown }>(child) &&
      child.props.serverPagination,
  );
  expect(isValidElement(table) && table.props).toMatchObject({
    initialSearch: "Fixture lead",
    initialType: "credit_card",
    initialSort: "name:asc",
    filterHrefBase: "/admin/documents",
    serverPagination: { page: 1, pageSize: 10, total: 120 },
  });
});
