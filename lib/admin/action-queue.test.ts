import { describe, expect, it } from "vitest";
import type { WaMessage } from "@/lib/whatsapp/thread";
import { awaitingReplyCount } from "./action-queue";

const NOW = Date.parse("2026-07-28T12:00:00.000Z");

function message(over: Partial<WaMessage> & { id: string }): WaMessage {
  return {
    lead_id: null,
    direction: "inbound",
    channel: "whatsapp",
    from_number: "+447700900001",
    to_number: "+447728327316",
    body: "hello",
    status: "received",
    sent_at: "2026-07-28T11:00:00.000Z",
    handled_at: null,
    ...over,
  };
}

describe("awaitingReplyCount", () => {
  it("counts only threads whose newest message is inbound and unhandled", () => {
    expect(
      awaitingReplyCount(
        [
          message({ id: "1" }),
          message({
            id: "2",
            from_number: "+447700900002",
            handled_at: "2026-07-28T11:30:00.000Z",
          }),
          message({
            id: "3",
            from_number: "+447700900003",
            sent_at: "2026-07-28T10:00:00.000Z",
          }),
          message({
            id: "4",
            from_number: "+447700900003",
            to_number: "+447700900003",
            direction: "outbound",
          }),
        ],
        NOW,
      ),
    ).toBe(1);
  });
});
