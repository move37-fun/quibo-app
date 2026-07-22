import { describe, expect, it } from "vitest";
import {
  buildConversations,
  contactOf,
  isWindowOpen,
  threadFor,
  type WaMessage,
} from "./thread";

const NOW = Date.parse("2026-07-22T12:00:00Z");

function msg(over: Partial<WaMessage>): WaMessage {
  return {
    id: Math.random().toString(36).slice(2),
    lead_id: null,
    direction: "inbound",
    channel: "whatsapp",
    from_number: "+447111111111",
    to_number: "+447728327316",
    body: "hi",
    status: null,
    sent_at: "2026-07-22T11:00:00Z",
    ...over,
  };
}

describe("contactOf", () => {
  it("is the sender for inbound, the recipient for outbound", () => {
    expect(
      contactOf(msg({ direction: "inbound", from_number: "+447111111111" })),
    ).toBe("+447111111111");
    expect(
      contactOf(msg({ direction: "outbound", to_number: "+447222222222" })),
    ).toBe("+447222222222");
  });
});

describe("isWindowOpen", () => {
  it("is open when the last inbound is within 24h", () => {
    expect(isWindowOpen([msg({ sent_at: "2026-07-22T02:00:00Z" })], NOW)).toBe(
      true,
    );
  });
  it("is closed when the last inbound is older than 24h", () => {
    expect(isWindowOpen([msg({ sent_at: "2026-07-20T11:00:00Z" })], NOW)).toBe(
      false,
    );
  });
  it("is closed when there is no inbound message", () => {
    expect(
      isWindowOpen(
        [msg({ direction: "outbound", sent_at: "2026-07-22T11:00:00Z" })],
        NOW,
      ),
    ).toBe(false);
  });
});

describe("threadFor / buildConversations", () => {
  const messages: WaMessage[] = [
    msg({
      id: "a",
      direction: "inbound",
      from_number: "+447111111111",
      sent_at: "2026-07-22T09:00:00Z",
      body: "first",
    }),
    msg({
      id: "b",
      direction: "outbound",
      to_number: "+447111111111",
      sent_at: "2026-07-22T10:00:00Z",
      body: "reply",
    }),
    msg({
      id: "c",
      direction: "inbound",
      from_number: "+447999999999",
      sent_at: "2026-07-19T10:00:00Z",
      body: "old",
    }),
  ];

  it("threadFor returns one contact's messages oldest-first", () => {
    const t = threadFor(messages, "+447111111111");
    expect(t.map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("buildConversations groups by contact, newest-activity first, with window state", () => {
    const convos = buildConversations(messages, NOW);
    expect(convos.map((c) => c.contact)).toEqual([
      "+447111111111",
      "+447999999999",
    ]);
    const [recent, stale] = convos;
    expect(recent.count).toBe(2);
    expect(recent.lastBody).toBe("reply");
    expect(recent.windowOpen).toBe(true); // inbound at 09:00 same day
    expect(stale.windowOpen).toBe(false); // inbound 3 days ago
  });
});
