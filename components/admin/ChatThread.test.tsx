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

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
// Element.prototype.scrollIntoView — the thread auto-scrolls to the newest message on mount
// and on every arrival, and jsdom doesn't implement it.
import "../../test/dom-stubs";
import { type ChatMessage, ChatThread } from "@/components/admin/ChatThread";
import { LOCAL_ID_PREFIX } from "@/lib/whatsapp/thread";

const CONTACT = "+447911123456";

function msg(over: Partial<ChatMessage> & { id: string }): ChatMessage {
  return {
    direction: "inbound",
    channel: "whatsapp",
    body: "hello",
    status: null,
    sent_at: "2026-07-28T10:00:00.000Z",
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

afterEach(cleanup);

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
