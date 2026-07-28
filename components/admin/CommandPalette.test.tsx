// @vitest-environment jsdom

/**
 * Interactive tests for the ⌘K command palette.
 *
 * The palette's logic lives in the component — the shortcut handler, the debounced fetch
 * with its AbortController, the static-item filtering, and which href each result pushes.
 * None of that is reachable from a pure test, and the real browser path needs an
 * authenticated admin session, so this renders the component against jsdom with `fetch`
 * stubbed. It is the regression net for the failures that are actually likely: a
 * keystroke race showing stale rows, filtering that hides a server hit, or a result
 * navigating to the wrong place.
 *
 * NOT covered here (deliberately, and stated so the gap isn't mistaken for coverage):
 * cmdk's and Base UI's real focus/scroll behaviour, which jsdom only approximates.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { AdminThemeProvider } from "@/components/admin/AdminThemeProvider";
import { CommandPalette } from "@/components/admin/CommandPalette";
import type { SearchResults } from "@/lib/admin/search";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const LEAD_ID = "0f9c1e2a-4b5d-4c6e-8f70-1a2b3c4d5e6f";
const CONTACT = "+447911123456";

const RESULTS: SearchResults = {
  leads: [
    {
      id: LEAD_ID,
      name: "Joan Smith",
      email: "joan@example.com",
      mobile: "07911 123456",
      status: "contacted",
      created_at: "2026-07-01T10:00:00.000Z",
    },
  ],
  enquiries: [
    {
      id: "8c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
      name: "Joan Enquirer",
      email: "enquiry@example.com",
      phone: null,
      created_at: "2026-07-02T10:00:00.000Z",
    },
  ],
  conversations: [
    {
      contact: CONTACT,
      // Null on purpose: the "no lead row" case is the only thing this source can find.
      leadId: null,
      lastBody: "Sent my statements over",
      lastAt: "2026-07-03T10:00:00.000Z",
    },
  ],
};

/** Records every URL fetched, so debounce coalescing can be asserted. */
let fetched: string[] = [];

function stubFetch(payload: SearchResults = RESULTS, ok = true) {
  fetched = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      fetched.push(String(url));
      return Promise.resolve({
        ok,
        status: ok ? 200 : 500,
        json: () => Promise.resolve(payload),
      } as Response);
    }),
  );
}

/** The provider is real, not a stub — CommandPalette calls useAdminTheme(). */
function renderPalette() {
  return render(
    <AdminThemeProvider>
      <CommandPalette />
    </AdminThemeProvider>,
  );
}

function pressShortcut(key = "k", modifier: "meta" | "ctrl" = "meta") {
  fireEvent.keyDown(window, {
    key,
    metaKey: modifier === "meta",
    ctrlKey: modifier === "ctrl",
  });
}

function searchInput(): HTMLInputElement {
  return screen.getByPlaceholderText(/Search leads, enquiries/i);
}

/** Type into the palette input (cmdk's Input is controlled via onValueChange). */
function type(value: string) {
  fireEvent.change(searchInput(), { target: { value } });
}

async function openPalette() {
  pressShortcut();
  await waitFor(() => expect(searchInput()).toBeTruthy());
}

beforeEach(() => {
  push.mockClear();
  stubFetch();
});

afterEach(() => {
  // RTL's auto-cleanup only runs with `globals: true`, which this repo doesn't set.
  cleanup();
  vi.unstubAllGlobals();
});

describe("trigger", () => {
  it("renders with the platform shortcut hint", () => {
    renderPalette();
    expect(screen.getByText("Search…")).toBeTruthy();
    // jsdom's navigator.platform isn't a Mac, so the Ctrl spelling is expected here;
    // the ⌘ variant is a post-mount platform read.
    expect(screen.getByText("Ctrl K")).toBeTruthy();
  });

  it("opens the palette when clicked", async () => {
    renderPalette();
    fireEvent.click(screen.getByText("Search…"));
    await waitFor(() => expect(searchInput()).toBeTruthy());
  });
});

describe("keyboard shortcut", () => {
  it("opens on ⌘K", async () => {
    renderPalette();
    await openPalette();
  });

  it("opens on Ctrl+K", async () => {
    renderPalette();
    pressShortcut("k", "ctrl");
    await waitFor(() => expect(searchInput()).toBeTruthy());
  });

  it("toggles closed on a second press", async () => {
    renderPalette();
    await openPalette();
    pressShortcut();
    await waitFor(() =>
      expect(
        screen.queryByPlaceholderText(/Search leads, enquiries/i),
      ).toBeNull(),
    );
  });

  it("ignores k without a modifier", () => {
    renderPalette();
    fireEvent.keyDown(window, { key: "k" });
    expect(
      screen.queryByPlaceholderText(/Search leads, enquiries/i),
    ).toBeNull();
  });
});

describe("destinations and actions", () => {
  it("lists every destination group and both actions on an empty query", async () => {
    renderPalette();
    await openPalette();
    // Spot-check one entry per group, including the account-menu-only Profile page.
    expect(screen.getByText("Overview")).toBeTruthy();
    expect(screen.getByText("Leads")).toBeTruthy();
    expect(screen.getByText("Payments")).toBeTruthy();
    expect(screen.getByText("Profile")).toBeTruthy();
    expect(screen.getByText("Log out")).toBeTruthy();
    expect(screen.getByText(/Switch theme/)).toBeTruthy();
  });

  it("does not search on an empty query", async () => {
    renderPalette();
    await openPalette();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fetched).toEqual([]);
  });

  it("matches on a keyword the label doesn't contain", async () => {
    renderPalette();
    await openPalette();
    type("inbox");
    // "WhatsApp" has no "inbox" in its label — this only passes if keywords are wired in.
    await waitFor(() => expect(screen.getByText("WhatsApp")).toBeTruthy());
    expect(screen.queryByText("Payments")).toBeNull();
  });

  it("navigates to a destination on select", async () => {
    renderPalette();
    await openPalette();
    fireEvent.click(screen.getByText("Payments"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/payments"));
  });

  it("submits the sign-out form for Log out rather than navigating", async () => {
    // Spied, not invoked for real: jsdom doesn't implement form submission and would
    // log a "Not implemented" error.
    const requestSubmit = vi
      .spyOn(HTMLFormElement.prototype, "requestSubmit")
      .mockImplementation(() => {});
    renderPalette();
    await openPalette();
    fireEvent.click(screen.getByText("Log out"));
    await waitFor(() => expect(requestSubmit).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
    requestSubmit.mockRestore();
  });
});

describe("search", () => {
  it("does not fetch below the minimum query length", async () => {
    renderPalette();
    await openPalette();
    type("j");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fetched).toEqual([]);
  });

  it("fetches the encoded term and renders all three result groups", async () => {
    renderPalette();
    await openPalette();
    type("joan smith");
    await waitFor(() =>
      expect(fetched).toEqual(["/api/admin/search?q=joan%20smith"]),
    );
    await waitFor(() => expect(screen.getByText("Joan Smith")).toBeTruthy());
    expect(screen.getByText("Joan Enquirer")).toBeTruthy();
    expect(screen.getByText(CONTACT)).toBeTruthy();
    // Group headings prove the results are grouped, not flattened into one list.
    expect(screen.getByText("Leads")).toBeTruthy();
    expect(screen.getByText("Contact enquiries")).toBeTruthy();
  });

  it("coalesces a burst of keystrokes into one request for the final term", async () => {
    renderPalette();
    await openPalette();
    type("j");
    type("jo");
    type("joan");
    await waitFor(() => expect(fetched.length).toBe(1));
    expect(fetched[0]).toBe("/api/admin/search?q=joan");
    // Hold past the debounce window to be sure no earlier timer fires late.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fetched.length).toBe(1);
  });

  it("marks a conversation with no matching lead", async () => {
    renderPalette();
    await openPalette();
    type("07911");
    await waitFor(() => expect(screen.getByText("No lead")).toBeTruthy());
  });

  it("shows the empty state when nothing matches", async () => {
    stubFetch({ leads: [], enquiries: [], conversations: [] });
    renderPalette();
    await openPalette();
    type("zzzznothing");
    await waitFor(() => expect(screen.getByText("No results.")).toBeTruthy());
  });

  it("distinguishes a failed search from an empty one", async () => {
    stubFetch(RESULTS, false);
    renderPalette();
    await openPalette();
    type("joan");
    await waitFor(() =>
      expect(screen.getByText(/Search unavailable/)).toBeTruthy(),
    );
    expect(screen.queryByText("No results.")).toBeNull();
  });
});

describe("result navigation", () => {
  it("opens a lead's detail page", async () => {
    renderPalette();
    await openPalette();
    type("joan");
    await waitFor(() => expect(screen.getByText("Joan Smith")).toBeTruthy());
    fireEvent.click(screen.getByText("Joan Smith"));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(`/admin/leads/${LEAD_ID}`),
    );
  });

  it("lands an enquiry on the table with the term pre-filled", async () => {
    renderPalette();
    await openPalette();
    type("joan");
    await waitFor(() => expect(screen.getByText("Joan Enquirer")).toBeTruthy());
    fireEvent.click(screen.getByText("Joan Enquirer"));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/admin/contact-enquiries?q=joan"),
    );
  });

  it("opens a WhatsApp thread with the contact encoded", async () => {
    renderPalette();
    await openPalette();
    type("07911");
    await waitFor(() => expect(screen.getByText(CONTACT)).toBeTruthy());
    fireEvent.click(screen.getByText(CONTACT));
    // The leading + MUST be percent-encoded or the inbox reads it as a space.
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/admin/whatsapp?c=%2B447911123456"),
    );
  });
});
