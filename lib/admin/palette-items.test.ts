import { describe, expect, it } from "vitest";
import {
  ADMIN_NAV_ACCOUNT,
  ADMIN_NAV_MAIN,
  ADMIN_NAV_RECORDS,
  ADMIN_NAV_SECONDARY,
} from "./nav";
import {
  matchesQuery,
  PALETTE_ACTIONS,
  paletteDestinations,
} from "./palette-items";

// Flattened the same way paletteDestinations() flattens it. If a nav group is added
// there and not here these assertions go quiet rather than failing, so keep the two in
// lockstep — the same caveat nav.test.ts carries.
const ALL_NAV = [
  ...ADMIN_NAV_MAIN,
  ...ADMIN_NAV_SECONDARY,
  ...ADMIN_NAV_RECORDS.items,
  ...ADMIN_NAV_ACCOUNT,
];

describe("paletteDestinations", () => {
  it("covers every nav destination exactly once", () => {
    const hrefs = paletteDestinations().map((d) => d.href);
    expect(hrefs).toHaveLength(ALL_NAV.length);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const link of ALL_NAV) {
      expect(hrefs).toContain(link.href);
    }
  });

  it("includes the account-menu page, which the sidebar body never renders", () => {
    // /admin/profile is reachable only from the footer menu, so it's the one most
    // likely to be forgotten by a hand-kept list.
    const profile = paletteDestinations().find(
      (d) => d.href === "/admin/profile",
    );
    expect(profile?.group).toBe("Account");
  });

  it("groups records under Records and everything else under Go to", () => {
    const byHref = new Map(paletteDestinations().map((d) => [d.href, d]));
    for (const item of ADMIN_NAV_RECORDS.items) {
      expect(byHref.get(item.href)?.group).toBe("Records");
    }
    expect(byHref.get("/admin")?.group).toBe("Go to");
    expect(byHref.get("/admin/leads")?.group).toBe("Go to");
    // Admins comes from ADMIN_NAV_SECONDARY but is still just a destination.
    expect(byHref.get("/admin/admins")?.group).toBe("Go to");
  });

  it("carries the label and icon through from the nav definition", () => {
    const leads = ADMIN_NAV_MAIN.find((i) => i.href === "/admin/leads");
    const entry = paletteDestinations().find((d) => d.href === "/admin/leads");
    expect(entry?.label).toBe(leads?.label);
    expect(entry?.icon).toBe(leads?.icon);
  });

  it("attaches synonyms where they exist and an empty list otherwise", () => {
    const entries = paletteDestinations();
    expect(
      entries.find((d) => d.href === "/admin/whatsapp")?.keywords,
    ).toContain("inbox");
    for (const entry of entries) {
      expect(Array.isArray(entry.keywords)).toBe(true);
    }
  });
});

describe("PALETTE_ACTIONS", () => {
  it("offers the two non-navigation commands with unique ids", () => {
    const ids = PALETTE_ACTIONS.map((a) => a.id);
    expect(ids).toEqual(["switch-theme", "log-out"]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("matchesQuery", () => {
  it("matches everything on an empty or whitespace query", () => {
    expect(matchesQuery("", ["Leads"])).toBe(true);
    expect(matchesQuery("   ", ["Leads"])).toBe(true);
  });

  it("matches a case-insensitive substring of the label", () => {
    expect(matchesQuery("lea", ["Leads"])).toBe(true);
    expect(matchesQuery("LEA", ["Leads"])).toBe(true);
    expect(matchesQuery("ead", ["Leads"])).toBe(true);
  });

  it("matches on a keyword the label doesn't contain", () => {
    expect(matchesQuery("inbox", ["WhatsApp", "messages", "inbox"])).toBe(true);
  });

  it("returns false when nothing matches", () => {
    expect(matchesQuery("payments", ["Leads", "customers"])).toBe(false);
  });

  it("ignores surrounding whitespace in the query", () => {
    expect(matchesQuery("  leads  ", ["Leads"])).toBe(true);
  });

  it("returns false for an empty haystack list", () => {
    expect(matchesQuery("leads", [])).toBe(false);
  });
});
