import { describe, expect, it } from "vitest";
import {
  ADMIN_NAV_ACCOUNT,
  ADMIN_NAV_MAIN,
  ADMIN_NAV_RECORDS,
  ADMIN_NAV_SECONDARY,
  breadcrumbTrail,
  navIsActive,
} from "./nav";

// Every section destination, flattened the same way ALL_NAV_LINKS is, minus the
// /admin root. Must mirror that private list exactly — including ADMIN_NAV_ACCOUNT,
// whose /admin/profile page is reachable only from the footer account menu and so is
// easy to forget. If a group is added to ALL_NAV_LINKS and not here, these loops go
// quiet rather than failing, so keep the two in lockstep.
const SECTION_LINKS = [
  ...ADMIN_NAV_MAIN,
  ...ADMIN_NAV_RECORDS.items,
  ...ADMIN_NAV_SECONDARY,
  ...ADMIN_NAV_ACCOUNT,
].filter((l) => l.href !== "/admin");

const OVERVIEW_LINK = { label: "Overview", href: "/admin" };
const LEAD_ID = "0f9c1e2a-4b5d-4c6e-8f70-1a2b3c4d5e6f";

describe("admin navigation labels", () => {
  it("uses a channel-neutral label for the messaging inbox", () => {
    expect(
      ADMIN_NAV_MAIN.find((link) => link.href === "/admin/whatsapp")?.label,
    ).toBe("Messaging");
  });
});

describe("navIsActive", () => {
  it("matches the /admin root exactly, never as a prefix", () => {
    // The root is special-cased for a reason: a prefix match would light Overview up
    // on every single admin page, so two sidebar items would look active at once.
    expect(navIsActive("/admin", "/admin")).toBe(true);
    expect(navIsActive("/admin/leads", "/admin")).toBe(false);
    expect(navIsActive("/admin/leads/abc", "/admin")).toBe(false);
  });

  it("still matches the root when the pathname has a trailing slash", () => {
    expect(navIsActive("/admin/", "/admin")).toBe(true);
    expect(navIsActive("/admin//", "/admin")).toBe(true);
  });

  it("matches a section on its own route and on anything below it", () => {
    expect(navIsActive("/admin/leads", "/admin/leads")).toBe(true);
    expect(navIsActive("/admin/leads/", "/admin/leads")).toBe(true);
    expect(navIsActive(`/admin/leads/${LEAD_ID}`, "/admin/leads")).toBe(true);
    expect(navIsActive(`/admin/leads/${LEAD_ID}/notes`, "/admin/leads")).toBe(
      true,
    );
  });

  it("matches whole segments, not bare string prefixes", () => {
    // "/admin/leadsx" is a different section that merely shares a prefix.
    expect(navIsActive("/admin/leadsx", "/admin/leads")).toBe(false);
    expect(navIsActive("/admin", "/admin/leads")).toBe(false);
    expect(navIsActive("/dashboard/leads", "/admin/leads")).toBe(false);
  });

  it("activates each nav destination on its own href", () => {
    for (const link of SECTION_LINKS) {
      expect(navIsActive(link.href, link.href)).toBe(true);
      expect(navIsActive(`${link.href}/`, link.href)).toBe(true);
    }
  });

  it("activates exactly one destination per route", () => {
    // Guards against a nav entry whose href nests inside another's and would light
    // two sidebar rows at once.
    for (const link of SECTION_LINKS) {
      const active = SECTION_LINKS.filter((l) =>
        navIsActive(link.href, l.href),
      );
      expect(active).toEqual([link]);
    }
  });
});

describe("breadcrumbTrail", () => {
  it("returns a lone unlinked Overview crumb on /admin", () => {
    const trail = breadcrumbTrail("/admin");
    expect(trail).toEqual([{ label: "Overview" }]);
    // The current page is never a link — that's the whole contract of the last crumb.
    expect(trail[0].href).toBeUndefined();
  });

  it("resolves every section link to [Overview, Section]", () => {
    for (const link of SECTION_LINKS) {
      const trail = breadcrumbTrail(link.href);
      expect(trail).toEqual([OVERVIEW_LINK, { label: link.label }]);
      expect(trail[1].href).toBeUndefined();
    }
  });

  it("names the section from the nav entry, not the URL", () => {
    // Spot-checked one per array so a failure points at a route, not an index.
    expect(breadcrumbTrail("/admin/leads")).toEqual([
      OVERVIEW_LINK,
      { label: "Leads" },
    ]);
    expect(breadcrumbTrail("/admin/audit")).toEqual([
      OVERVIEW_LINK,
      { label: "Audit log" },
    ]);
    expect(breadcrumbTrail("/admin/admins")).toEqual([
      OVERVIEW_LINK,
      { label: "Admins" },
    ]);
  });

  it("links the section crumb once it is no longer the current page", () => {
    expect(breadcrumbTrail(`/admin/leads/${LEAD_ID}`)).toEqual([
      OVERVIEW_LINK,
      { label: "Leads", href: "/admin/leads" },
      { label: "0f9c1e2a…" },
    ]);
  });

  it("labels a deeper route from its last segment, dropping the middle", () => {
    // Three crumbs, not four: the lead id is deliberately not given its own crumb.
    expect(breadcrumbTrail(`/admin/leads/${LEAD_ID}/notes`)).toEqual([
      OVERVIEW_LINK,
      { label: "Leads", href: "/admin/leads" },
      { label: "notes" },
    ]);
  });

  it("ignores a trailing slash on a section route", () => {
    // A trailing slash is formatting, not a deeper route — so this is the Leads
    // section itself, not a detail page whose leaf is labelled "leads".
    for (const pathname of ["/admin/leads/", "/admin/leads//"]) {
      const trail = breadcrumbTrail(pathname);
      expect(trail).toEqual([OVERVIEW_LINK, { label: "Leads" }]);
      expect(trail[1].href).toBeUndefined();
    }
  });

  it("ignores a trailing slash on /admin itself", () => {
    const trail = breadcrumbTrail("/admin/");
    expect(trail).toEqual([{ label: "Overview" }]);
    expect(trail[0].href).toBeUndefined();
  });

  it("ignores a trailing slash on a detail route", () => {
    // Normalising must not shift the leaf label off the id onto the empty segment.
    expect(breadcrumbTrail(`/admin/leads/${LEAD_ID}/`)).toEqual([
      OVERVIEW_LINK,
      { label: "Leads", href: "/admin/leads" },
      { label: "0f9c1e2a…" },
    ]);
  });

  describe("leaf segment shortening", () => {
    const leaf = (segment: string) =>
      breadcrumbTrail(`/admin/leads/${segment}`)[2].label;

    it("passes short segments through verbatim", () => {
      expect(leaf("abc123")).toBe("abc123");
      // Exactly 12 characters — the boundary is inclusive.
      expect(leaf("0f9c1e2a4b5d")).toBe("0f9c1e2a4b5d");
    });

    it("truncates anything longer to 8 characters plus an ellipsis", () => {
      expect(leaf("0f9c1e2a4b5d6")).toBe("0f9c1e2a…");
      expect(leaf(LEAD_ID)).toBe("0f9c1e2a…");
    });

    it("decodes before measuring, so an escape counts as one character", () => {
      // Raw this is 16 chars and would truncate to "John%20A…"; decoded it is 12
      // and survives whole. Proves the order of decode and length check.
      expect(leaf("John%20A%20Smith")).toBe("John A Smith");
      expect(leaf("John%20Smith")).toBe("John Smith");
    });

    it("falls back to the raw segment when the escape is malformed", () => {
      // decodeURIComponent throws on these; a breadcrumb must not take the admin
      // page down over a hand-typed URL.
      expect(() => breadcrumbTrail("/admin/leads/%")).not.toThrow();
      expect(leaf("%")).toBe("%");
      expect(leaf("%E0%A4%A")).toBe("%E0%A4%A");
    });
  });

  describe("unrecognised paths", () => {
    it("falls back to a lone unlinked Overview crumb", () => {
      for (const pathname of ["/admin/nope", "/admin/nope/deeper"]) {
        const trail = breadcrumbTrail(pathname);
        expect(trail).toEqual([{ label: "Overview" }]);
        expect(trail[0].href).toBeUndefined();
      }
    });

    it("matches whole segments rather than bare string prefixes", () => {
      // "/admin/leadsx" starts with "/admin/leads" but is a different section.
      expect(breadcrumbTrail("/admin/leadsx")).toEqual([{ label: "Overview" }]);
    });

    it("falls back on paths outside /admin", () => {
      expect(breadcrumbTrail("/dashboard")).toEqual([{ label: "Overview" }]);
      expect(breadcrumbTrail("/")).toEqual([{ label: "Overview" }]);
    });
  });
});

it("does not offer retired blocked returns in Records", () => {
  expect(ADMIN_NAV_RECORDS.items.map((item) => item.href)).not.toContain(
    "/admin/tr2-refusals",
  );
});

it("does not offer retired lead imports in Records", () => {
  expect(ADMIN_NAV_RECORDS.items.map((item) => item.href)).not.toContain(
    "/admin/lead-imports",
  );
});
