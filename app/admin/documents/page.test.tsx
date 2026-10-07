import { Children, isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/lib/admin/documents", () => ({ loadAdminDocuments: h.load }));
vi.mock("@/components/admin/DocumentsView", () => ({
  loadDocumentBatches: async () => [],
}));

import Page from "./page";

/** Collect server-rendered links without replacing the page's paging logic. */
function hrefs(node: ReactNode): string[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ href?: string; children?: ReactNode }>(child))
      return [];
    return [
      ...(child.props.href ? [child.props.href] : []),
      ...hrefs(child.props.children),
    ];
  });
}
it("searches and sorts across pages and retains both criteria on pagination links", async () => {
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
    offset: 50,
    limit: 50,
  });
  const links = hrefs(page).filter((href) =>
    href.startsWith("/admin/documents?"),
  );
  expect(links).toHaveLength(2);
  for (const href of links) {
    const params = new URL(href, "http://localhost").searchParams;
    expect(params.get("q")).toBe("Fixture lead");
    expect(params.get("sort")).toBe("name:asc");
    expect(params.get("type")).toBe("credit_card");
  }
});
