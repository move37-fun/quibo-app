// @vitest-environment jsdom

/**
 * Tests the one ChatThread behaviour the live inbox depends on: re-syncing when the server
 * hands down a new `initialMessages`.
 *
 * That prop change IS the live update — AutoRefresh re-renders the page, the page re-reads
 * the thread, and this component has to reflect it without dropping what the browser knows.
 * Both directions are regressions someone would actually ship: drop the sync and the inbox
 * looks frozen again; make it a wholesale replace and a sent-but-unpersisted message
 * disappears, inviting a staff member to message a customer twice.
 *
 * NOT covered here: the send path (needs Twilio + an admin session) and the confirm flow.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
// Element.prototype.scrollIntoView — the thread auto-scrolls to the newest message on mount
// and on every arrival, and jsdom doesn't implement it.
import "../../test/dom-stubs";
import { type ChatMessage, ChatThread } from "@/components/admin/ChatThread";
import { LOCAL_ID_PREFIX } from "@/lib/whatsapp/thread";

// ChatThread's dismissal action calls router.refresh() so the sidebar badge follows a
// successful POST — same mocking pattern as CategorizeButton/StatementParseRunner.
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const CONTACT = "+447911123456";

function msg(over: Partial<ChatMessage> & { id: string }): ChatMessage {
  return {
    direction: "inbound",
    channel: "whatsapp",
    body: "hello",
    status: null,
    sent_at: "2026-07-28T10:00:00.000Z",
    handled_at: null,
    ...over,
  };
}

function renderThread(initialMessages: ChatMessage[]) {
  return render(
    <ChatThread
      contact={CONTACT}
      initialMessages={initialMessages}
      windowOpen={true}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("inbound WhatsApp documents", () => {
  it("renders a stored document's filename as an accessible new-tab opener", () => {
    renderThread([
      msg({
        id: "00000000-0000-4000-8000-000000000001",
        body: "[WhatsApp document]",
        media_state: "ready",
        media_filename: "statement.pdf",
      }),
    ]);
    expect(
      screen.getByRole("button", { name: "statement.pdf, opens in a new tab" }),
    ).not.toBeNull();
    expect(screen.queryByText("[WhatsApp document]")).toBeNull();
  });

  it("uses a useful label when Meta supplied no filename", () => {
    renderThread([
      msg({
        id: "00000000-0000-4000-8000-000000000001",
        body: "[WhatsApp document]",
        media_state: "ready",
        media_filename: null,
      }),
    ]);
    expect(
      screen.getByRole("button", {
        name: "Open attachment, opens in a new tab",
      }),
    ).not.toBeNull();
  });

  it.each(["pending", "unavailable", null] as const)(
    "does not offer a broken link for %s media state",
    (media_state) => {
      renderThread([
        msg({
          id: "00000000-0000-4000-8000-000000000001",
          body: "[WhatsApp document]",
          media_state,
        }),
      ]);
      expect(
        screen.queryByRole("button", { name: /opens in a new tab/i }),
      ).toBeNull();
      expect(screen.getByText("[WhatsApp document]")).not.toBeNull();
      if (media_state === "pending")
        expect(screen.getByText("Saving attachment…")).not.toBeNull();
      if (media_state === "unavailable")
        expect(screen.getByText("Attachment unavailable")).not.toBeNull();
    },
  );
});

describe("outbound link click status", () => {
  it("shows a separate status for each WhatsApp message", () => {
    renderThread([
      Object.assign(
        msg({ id: "sent-a", direction: "outbound", body: "first link" }),
        {
          linkClickStatus: "click_recorded",
          firstClickedAt: "2026-10-30T12:00:00Z",
        },
      ),
      Object.assign(
        msg({ id: "sent-b", direction: "outbound", body: "second link" }),
        {
          linkClickStatus: "no_click_recorded",
          firstClickedAt: null,
        },
      ),
    ]);
    expect(screen.getByText("Click recorded")).not.toBeNull();
    expect(screen.getByText("No click recorded")).not.toBeNull();
  });
});

describe("inbox thread layout", () => {
  it("shows a mobile back icon in the shared header", () => {
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[]}
        windowOpen
        backHref="/admin/whatsapp"
      />,
    );
    expect(
      screen
        .getByRole("link", { name: "Back to conversations" })
        .getAttribute("href"),
    ).toBe("/admin/whatsapp");
  });

  it("starts on WhatsApp even when the free-form window is closed", () => {
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[]}
        windowOpen={false}
        smsConfigured
      />,
    );
    expect(
      screen
        .getByRole("button", { name: "WhatsApp" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
});

describe("manual Utility templates", () => {
  it("fills the approved v3 reminder from the lead before staff confirms it", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url === "/api/admin/whatsapp/templates"
        ? {
            ok: true,
            json: async () => ({
              templates: [
                {
                  sid: "meta:calculator_estimate_document_reminder_v3:en_GB",
                  name: "calculator_estimate_document_reminder_v3",
                  language: "en_GB",
                  body: "Hi {{1}}, your estimate was {{2}}. Continue here: {{3}}.",
                  variables: { "1": "", "2": "", "3": "" },
                },
              ],
            }),
          }
        : {
            ok: true,
            json: async () => ({
              kind: "ready",
              variables: {
                "1": "Dave",
                "2": "£1,200 - £1,800",
                "3": "https://quibo.co.uk/upload/synthetic-token",
              },
            }),
          },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <ChatThread
        contact={CONTACT}
        leadId="00000000-0000-4000-8000-000000000001"
        leadName="Dave Smith"
        initialMessages={[]}
        windowOpen={false}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: /calculator_estimate_document_reminder_v3/,
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          /Continue here: https:\/\/quibo.co.uk\/upload\/synthetic-token/,
        ),
      ).toBeTruthy(),
    );
    expect(screen.getByLabelText("First name")).toHaveProperty("value", "Dave");
    expect(screen.getByLabelText("Estimated refund range")).toHaveProperty(
      "value",
      "£1,200 - £1,800",
    );
    expect(screen.getByLabelText("Private upload link")).toHaveProperty(
      "value",
      "https://quibo.co.uk/upload/synthetic-token",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/leads/00000000-0000-4000-8000-000000000001/estimate-reminder",
      { method: "POST" },
    );
    expect(screen.queryByRole("button", { name: "Confirm send" })).toBeNull();
  });

  it("offers approved templates during an open reply window and previews a prepared reminder before confirmation", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url === "/api/admin/whatsapp/templates")
          return {
            ok: true,
            json: async () => ({
              templates: [
                {
                  sid: "meta:calculator_estimate_document_reminder_v2:en_GB",
                  name: "calculator_estimate_document_reminder_v2",
                  language: "en_GB",
                  body: "{{3}}\n\nHi {{1}}, you are owed {{2}}.",
                  variables: { "1": "", "2": "", "3": "" },
                },
                {
                  sid: "meta:another_utility:en_GB",
                  name: "another_utility",
                  language: "en_GB",
                  body: "Case {{1}}",
                  variables: { "1": "" },
                },
              ],
            }),
          };
        return {
          ok: true,
          json: async () => ({
            kind: "ready",
            variables: {
              "1": "Dave",
              "2": "£1,200 - £1,800",
              "3": "https://quibo.co.uk/upload/private",
            },
          }),
        };
      }),
    );
    render(
      <ChatThread
        contact={CONTACT}
        leadId="00000000-0000-4000-8000-000000000001"
        leadName="Dave Smith"
        initialMessages={[msg({ id: "a" })]}
        windowOpen
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use template" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: /calculator_estimate_document_reminder_v2/,
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByText(/https:\/\/quibo.co.uk\/upload\/private/),
      ).toBeTruthy(),
    );
    expect(screen.getByLabelText("First name")).toBeTruthy();
    expect(screen.getByLabelText("Estimated refund range")).toBeTruthy();
    expect(screen.getByLabelText("Private upload link")).toBeTruthy();
    expect(
      screen.getByText(/Hi Dave, you are owed £1,200 - £1,800/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /another_utility/ }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm send" })).toBeNull();
    expect(calls).toContain(
      "/api/admin/leads/00000000-0000-4000-8000-000000000001/estimate-reminder",
    );
    fireEvent.click(screen.getByRole("button", { name: /another_utility/ }));
    fireEvent.change(screen.getByLabelText("1"), {
      target: { value: "CASE-123" },
    });
    expect(screen.getByText("Case CASE-123")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send template" }));
    expect(screen.getByRole("button", { name: "Confirm send" })).toBeTruthy();
  });

  it.each([
    ["documents_uploaded", /already uploaded documents/i],
    ["documents_unavailable", /document status could not be checked/i],
    ["estimate_unavailable", /no refund estimate is available/i],
  ])(
    "explains %s and leaves reminder variables empty",
    async (reason, expected) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) =>
          url === "/api/admin/whatsapp/templates"
            ? {
                ok: true,
                json: async () => ({
                  templates: [
                    {
                      sid: "meta:calculator_estimate_document_reminder_v2:en_GB",
                      name: "calculator_estimate_document_reminder_v2",
                      language: "en_GB",
                      body: "Hi {{1}}, {{2}} {{3}}",
                      variables: { "1": "", "2": "", "3": "" },
                    },
                  ],
                }),
              }
            : {
                ok: true,
                json: async () => ({
                  kind: "unavailable",
                  reason,
                }),
              },
        ),
      );
      render(
        <ChatThread
          contact={CONTACT}
          leadId="00000000-0000-4000-8000-000000000001"
          leadName="Dave Smith"
          initialMessages={[]}
          windowOpen={false}
        />,
      );
      fireEvent.click(
        await screen.findByRole("button", {
          name: /calculator_estimate_document_reminder_v2/,
        }),
      );
      await waitFor(() => expect(screen.getByText(expected)).toBeTruthy());
      expect(
        screen
          .getByRole("button", { name: "Send template" })
          .hasAttribute("disabled"),
      ).toBe(true);
    },
  );
});

describe("message channel picker", () => {
  it("lets staff select SMS in local development and explains when sending is not configured", () => {
    renderThread([msg({ id: "a" })]);

    const smsButton = screen.getByRole("button", { name: "SMS" });
    expect(smsButton.hasAttribute("disabled")).toBe(false);
    fireEvent.click(smsButton);

    expect(smsButton.getAttribute("aria-pressed")).toBe("true");
    expect(
      screen.getByText("SMS sending isn't configured in this environment.", {
        exact: true,
      }),
    ).toBeTruthy();
  });
});

describe("live re-sync", () => {
  it("shows a message that arrives in a later server render", () => {
    const { rerender } = renderThread([msg({ id: "a", body: "first" })]);
    expect(screen.getByText("first")).toBeTruthy();
    expect(screen.queryByText("just arrived")).toBeNull();

    // What an AutoRefresh tick produces: same component, new props.
    rerender(
      <ChatThread
        contact={CONTACT}
        initialMessages={[
          msg({ id: "a", body: "first" }),
          msg({ id: "b", body: "just arrived" }),
        ]}
        windowOpen={true}
      />,
    );
    expect(screen.getByText("just arrived")).toBeTruthy();
  });

  it("reflects an updated delivery status on an existing message", () => {
    const { rerender } = renderThread([
      msg({
        id: "a",
        direction: "outbound",
        body: "sent it",
        status: "queued",
      }),
    ]);
    expect(screen.getByText("· queued")).toBeTruthy();

    rerender(
      <ChatThread
        contact={CONTACT}
        initialMessages={[
          msg({
            id: "a",
            direction: "outbound",
            body: "sent it",
            status: "delivered",
          }),
        ]}
        windowOpen={true}
      />,
    );
    expect(screen.getByText("· delivered")).toBeTruthy();
    expect(screen.queryByText("· queued")).toBeNull();
  });

  it("drops a message the server no longer returns", () => {
    const { rerender } = renderThread([
      msg({ id: "a", body: "first" }),
      msg({ id: "b", body: "second" }),
    ]);
    rerender(
      <ChatThread
        contact={CONTACT}
        initialMessages={[msg({ id: "a", body: "first" })]}
        windowOpen={true}
      />,
    );
    expect(screen.queryByText("second")).toBeNull();
  });
});

describe("optimistic rows the server will never have", () => {
  it("shows the tracked link and click status even when message persistence failed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          ok: true,
          persisted: false,
          sentBody: "Visit https://quibo.co.uk/go/opaque",
          linkClickStatus: "no_click_recorded",
        }),
      })),
    );
    renderThread([msg({ id: "inbound" })]);
    fireEvent.change(screen.getByPlaceholderText(/Reply to .* by WhatsApp/), {
      target: { value: "Visit https://quibo.co.uk/upload/private" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm send" }));
    expect(
      await screen.findByText("Visit https://quibo.co.uk/go/opaque"),
    ).toBeTruthy();
    expect(screen.getByText("No click recorded")).toBeTruthy();
  });
  it("keeps a local-only message across a re-sync", () => {
    // Stands in for the send route's `persisted: false` branch: Twilio delivered it, the
    // INSERT failed, so no server render will ever include this row.
    const local = msg({
      id: `${LOCAL_ID_PREFIX}abc`,
      direction: "outbound",
      body: "sent but unrecorded",
    });
    const { rerender } = renderThread([msg({ id: "a", body: "first" }), local]);
    expect(screen.getByText("sent but unrecorded")).toBeTruthy();

    rerender(
      <ChatThread
        contact={CONTACT}
        initialMessages={[msg({ id: "a", body: "first" })]}
        windowOpen={true}
      />,
    );
    // Vanishing here is what would prompt a duplicate send to a real customer.
    expect(screen.getByText("sent but unrecorded")).toBeTruthy();
  });
});

describe("thread header", () => {
  it("names the person when the thread is matched to a lead", () => {
    render(
      <ChatThread
        contact={CONTACT}
        leadName="Andrew Blake"
        leadId="11111111-1111-4111-8111-111111111111"
        initialMessages={[msg({ id: "a" })]}
        windowOpen={true}
      />,
    );
    expect(screen.getByText("Andrew Blake")).toBeTruthy();
    // The number stays visible — it identifies the thread.
    expect(screen.getByText(CONTACT)).toBeTruthy();
  });

  it("falls back to the number when there is no lead name", () => {
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[msg({ id: "a" })]}
        windowOpen={true}
      />,
    );
    expect(screen.getByText(CONTACT)).toBeTruthy();
  });

  it("links the name to the lead only when leadHref is set", () => {
    // leadHref, not leadId — leadId alone must never imply navigation (see the
    // lead-detail page's own WhatsApp card, which has a leadId but no leadHref).
    const { unmount } = render(
      <ChatThread
        contact={CONTACT}
        leadName="Andrew Blake"
        leadId="11111111-1111-4111-8111-111111111111"
        leadHref="/admin/leads/11111111-1111-4111-8111-111111111111"
        initialMessages={[msg({ id: "a" })]}
        windowOpen={true}
      />,
    );
    const link = screen.getByRole("link", { name: "Andrew Blake" });
    expect(screen.queryByText(/view lead/i)).toBeNull();
    expect(link.getAttribute("href")).toBe(
      "/admin/leads/11111111-1111-4111-8111-111111111111",
    );
    unmount();

    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[msg({ id: "a" })]}
        windowOpen={true}
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("does not link to the lead when leadId is set but leadHref is not", () => {
    // Regression for the lead-detail page's WhatsApp card: it always has a leadId
    // (used in the send payload) but must never link back to the page it's on.
    render(
      <ChatThread
        contact={CONTACT}
        leadName="Andrew Blake"
        leadId="11111111-1111-4111-8111-111111111111"
        initialMessages={[msg({ id: "a" })]}
        windowOpen={true}
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders no header at all when there is no contact", () => {
    // No contact means no thread — a header asserting a name or a 24h-window state
    // would be a false claim (this is exactly the lead-detail card's common case:
    // 0 of 74 whatsapp_messages rows carry a lead_id on the test project).
    render(
      <ChatThread
        contact={null}
        leadId="11111111-1111-4111-8111-111111111111"
        leadName="Andrew Blake"
        leadHref="/admin/leads/11111111-1111-4111-8111-111111111111"
        initialMessages={[]}
        windowOpen={false}
      />,
    );
    expect(screen.queryByText("Andrew Blake")).toBeNull();
    expect(screen.queryByText(/24h window/)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows a day separator once per calendar day", () => {
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[
          msg({ id: "a", sent_at: "2026-07-28T09:00:00.000Z" }),
          msg({ id: "b", sent_at: "2026-07-28T10:00:00.000Z" }),
          msg({ id: "c", sent_at: "2026-07-29T09:00:00.000Z" }),
        ]}
        windowOpen={true}
      />,
    );
    // Two messages on the 28th share one separator.
    expect(screen.getAllByText("Tue 28 Jul")).toHaveLength(1);
    expect(screen.getAllByText("Wed 29 Jul")).toHaveLength(1);
  });

  it("does not repeat a day separator across a message with no timestamp", () => {
    // A server row Twilio never timestamped sits between two same-day messages — it must
    // not reset "the day so far" to null and cause the next message to re-show a
    // separator for a day that never changed.
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[
          msg({ id: "a", sent_at: "2026-07-28T09:00:00.000Z" }),
          msg({ id: "b", sent_at: null }),
          msg({ id: "c", sent_at: "2026-07-28T10:00:00.000Z" }),
        ]}
        windowOpen={true}
      />,
    );
    expect(screen.getAllByText("Tue 28 Jul")).toHaveLength(1);
  });
});

describe("marking a thread as needing no reply", () => {
  /** Minimal fetch stub that records the request and returns the route's success body. */
  function stubFetch() {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init?.body)) });
        return {
          ok: true,
          json: async () => ({ ok: true, handled: true }),
        } as Response;
      }),
    );
    return calls;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("offers the dismissal when the customer spoke last", () => {
    renderThread([msg({ id: "a" })]);
    expect(
      screen.getByRole("button", { name: /no reply needed/i }),
    ).toBeTruthy();
  });

  it("stays available when the 24h window is closed — that is the whole point", () => {
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[msg({ id: "a" })]}
        windowOpen={false}
      />,
    );
    expect(
      screen.getByRole("button", { name: /no reply needed/i }),
    ).toBeTruthy();
  });

  it("posts the contact, the intended state AND the rendered newest message id, then offers undo", async () => {
    const calls = stubFetch();
    renderThread([msg({ id: "a" })]);
    screen.getByRole("button", { name: /no reply needed/i }).click();
    await screen.findByRole("button", { name: /undo/i });
    expect(calls).toEqual([
      {
        url: "/api/admin/whatsapp/handled",
        body: { contact: CONTACT, handled: true, expectedMessageId: "a" },
      },
    ]);
  });

  it("does not fire a second POST for a double-click while the first request is in flight", async () => {
    const calls: { url: string; body: unknown }[] = [];
    let resolveFirst: (() => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init?.body)) });
        // Hold the first request open so a synchronous second click has a real window
        // to race in — the bug this guards against is two concurrent POSTs whose winner
        // is decided by response order, not by user intent.
        await new Promise<void>((resolve) => {
          resolveFirst = resolve;
        });
        return {
          ok: true,
          json: async () => ({ ok: true, handled: true }),
        } as Response;
      }),
    );
    renderThread([msg({ id: "a" })]);
    const button = screen.getByRole("button", { name: /no reply needed/i });
    button.click();
    button.click();
    resolveFirst?.();
    await screen.findByRole("button", { name: /undo/i });
    expect(calls).toHaveLength(1);
  });

  it("reverts the optimistic flag, refreshes, and explains itself on a 409 (a newer message arrived)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 409,
        json: async () => ({ error: "thread_moved_on" }),
      })),
    );
    renderThread([msg({ id: "a" })]);
    screen.getByRole("button", { name: /no reply needed/i }).click();
    expect(await screen.findByText(/new message/i)).toBeTruthy();
    // Reverted, not left flipped to Undo — the dismissal never happened server-side.
    expect(
      screen.getByRole("button", { name: /no reply needed/i }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /undo/i })).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  // The brief's own wording for the handled-state button ("Undo no reply needed")
  // would itself match /no reply needed/i, making the second assertion below
  // unsatisfiable — so the button reads plain "Undo" (aria-label carries the
  // longer explanation) and the "No reply needed" text lives in a separate,
  // non-interactive Badge instead. Both are asserted here.
  it("offers undo — not a second dismissal — for an already-handled thread", () => {
    renderThread([msg({ id: "a", handled_at: "2026-08-18T09:00:00.000Z" })]);
    expect(screen.getByRole("button", { name: /undo/i })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /no reply needed/i }),
    ).toBeNull();
    expect(screen.getByText("No reply needed")).toBeTruthy();
  });

  it("offers nothing when we spoke last — there is no dismissal to make", () => {
    renderThread([
      msg({ id: "a", sent_at: "2026-08-16T10:00:00.000Z" }),
      msg({
        id: "b",
        direction: "outbound",
        sent_at: "2026-08-17T10:00:00.000Z",
      }),
    ]);
    expect(
      screen.queryByRole("button", { name: /no reply needed/i }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /undo/i })).toBeNull();
  });

  // Regression for a review finding: a failed dismissal reverted the optimistic flag
  // correctly but showed the staff member NOTHING, because the error was rendered inside
  // the composer's `canSendOnChannel` subtree — which is exactly false when the WhatsApp
  // window is closed and SMS isn't configured, the one state this button exists for.
  // windowOpen={false} + no smsConfigured reproduces that exact branch.
  it("reverts the button and surfaces an error when the dismissal POST fails, even with the window closed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        json: async () => ({ error: "no_inbound" }),
      })),
    );
    render(
      <ChatThread
        contact={CONTACT}
        initialMessages={[msg({ id: "a" })]}
        windowOpen={false}
      />,
    );
    screen.getByRole("button", { name: /no reply needed/i }).click();
    expect(
      await screen.findByText(/could not update this thread/i),
    ).toBeTruthy();
    // Reverted, not left flipped to Undo.
    expect(
      screen.getByRole("button", { name: /no reply needed/i }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /undo/i })).toBeNull();
  });
});

/**
 * The template composer, which replaced a dead end. Before this, a closed window showed
 * "an approved template is required (not built yet)" and offered nothing — so a day-2
 * nudge was impossible from the dashboard even once Meta had approved the template.
 */
describe("template composer, window closed", () => {
  const TEMPLATE = {
    sid: "HX0cff24ada5987b37a488fc16fd54eccf",
    name: "statements_reminder_day2",
    language: "en_GB",
    body: "Hi {{1}}, it's Gabriel at Quibo.",
    variables: { "1": "Dave" },
  };

  /** Routes the templates GET and the send POST separately, capturing both. */
  function stubFetches(
    templates: unknown[],
    opts: { failTemplates?: boolean } = {},
  ) {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if (String(url).includes("/templates")) {
          return opts.failTemplates
            ? {
                ok: false,
                json: async () => ({ error: "Could not reach Twilio." }),
              }
            : { ok: true, json: async () => ({ templates }) };
        }
        return { ok: true, json: async () => ({ ok: true }) };
      }),
    );
    return calls;
  }

  function renderClosed(templates: unknown[], opts = {}) {
    const calls = stubFetches(templates, opts);
    render(
      <ChatThread
        contact={CONTACT}
        leadName="Dave Smith"
        initialMessages={[msg({ id: "a" })]}
        windowOpen={false}
      />,
    );
    return calls;
  }

  it("offers the approved templates instead of the old dead end", async () => {
    renderClosed([TEMPLATE]);
    expect(
      await screen.findByRole("button", { name: /statements_reminder_day2/ }),
    ).toBeTruthy();
    // The exact copy that used to be the whole branch.
    expect(screen.queryByText(/not built yet/i)).toBeNull();
  });

  it("previews the rendered body, prefilling the lead's first name", async () => {
    // Single-variable templates get the first name; the preview is the last point a
    // human reads the wording before a customer does.
    renderClosed([TEMPLATE]);
    (
      await screen.findByRole("button", { name: /statements_reminder_day2/ })
    ).click();
    expect(
      await screen.findByText("Hi Dave, it's Gabriel at Quibo."),
    ).toBeTruthy();
  });

  it("posts contentSid and variables, not a body", async () => {
    const calls = renderClosed([TEMPLATE]);
    (
      await screen.findByRole("button", { name: /statements_reminder_day2/ })
    ).click();
    (await screen.findByRole("button", { name: /send template/i })).click();
    (await screen.findByRole("button", { name: /confirm send/i })).click();

    await screen.findByText("Hi Dave, it's Gabriel at Quibo.");
    const post = calls.find((c) => c.init?.method === "POST");
    const body = JSON.parse(String(post?.init?.body));
    expect(body.contentSid).toBe(TEMPLATE.sid);
    expect(body.variables).toEqual({ "1": "Dave" });
    expect(body.body).toBeUndefined();
  });

  it("distinguishes 'could not ask Twilio' from 'nothing to send'", async () => {
    renderClosed([], { failTemplates: true });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/no approved templates/i)).toBeNull();
  });

  it("says so plainly when there are no approved templates", async () => {
    renderClosed([]);
    expect(await screen.findByText(/no approved templates/i)).toBeTruthy();
  });
});
