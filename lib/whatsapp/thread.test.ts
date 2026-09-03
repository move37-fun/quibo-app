import { describe, expect, it } from "vitest";
import {
  buildConversations,
  contactOf,
  isWindowOpen,
  LOCAL_ID_PREFIX,
  mergeThreadMessages,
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
    handled_at: null,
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

  /**
   * REGRESSION, and the reason lib/admin/lead-detail.ts derives its window from
   * `threadFor(getAllMessages(), contact)` rather than from `whatsapp_messages` filtered
   * by `lead_id`.
   *
   * Observed on staging, 2 Sep 2026: FIVE `leads` rows shared +447789975258, the inbound
   * webhook matches by phone and takes the first row it finds, so the customer's replies
   * attached to a July row while the lead being viewed held one outbound and no inbound.
   * The lead page reported "outside the 24h window" and refused a send that
   * POST /api/admin/whatsapp/send — which has always been contact-scoped — would have
   * accepted. The disagreement, not the window rule, was the bug.
   *
   * Asserts BOTH halves, because only the pair is evidence: contact scope says open, and
   * the lead-scoped filter that shipped says closed on the very same rows.
   */
  it("reports the window OPEN for a contact whose inbound reply is attached to a different lead_id", () => {
    const contact = "+447789975258";
    const all = [
      // The lead an admin is looking at: one outbound, nothing back.
      msg({
        lead_id: "lead-being-viewed",
        direction: "outbound",
        from_number: "+447728327316",
        to_number: contact,
        body: "template",
        sent_at: "2026-07-22T09:43:00Z",
      }),
      // The SAME person's reply, matched onto an older duplicate lead row.
      msg({
        lead_id: "older-duplicate-lead",
        direction: "inbound",
        from_number: contact,
        to_number: "+447728327316",
        body: "yes that's me",
        sent_at: "2026-07-22T11:51:00Z",
      }),
    ];

    expect(isWindowOpen(threadFor(all, contact), NOW)).toBe(true);

    // The shipped behaviour, kept as the contrast: filtering by the viewed lead drops the
    // only inbound message, so the window reads closed and the composer refuses.
    const leadScoped = all.filter((m) => m.lead_id === "lead-being-viewed");
    expect(isWindowOpen(leadScoped, NOW)).toBe(false);
  });
});

describe("mergeThreadMessages", () => {
  const server = [msg({ id: "a" }), msg({ id: "b" })];

  it("returns the server rows when nothing is local-only", () => {
    const merged = mergeThreadMessages(server, [msg({ id: "a" })]);
    expect(merged.map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("keeps a local-only row, appended after the server rows", () => {
    // The send-route `persisted: false` case: Twilio delivered it, the INSERT
    // failed, so no server row will ever exist for this message.
    const local = msg({ id: `${LOCAL_ID_PREFIX}xyz`, direction: "outbound" });
    const merged = mergeThreadMessages(server, [...server, local]);
    expect(merged.map((m) => m.id)).toEqual([
      "a",
      "b",
      `${LOCAL_ID_PREFIX}xyz`,
    ]);
  });

  it("does not duplicate an optimistic row once the server returns it", () => {
    // The normal path: the optimistic append used the real server id, so the
    // next poll must not show it twice.
    const merged = mergeThreadMessages(server, server);
    expect(merged.map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("drops local-only rows that the server has since superseded by id", () => {
    // Defensive: a row whose id stops being local-prefixed is server truth.
    const merged = mergeThreadMessages([...server, msg({ id: "c" })], server);
    expect(merged.map((m) => m.id)).toEqual(["a", "b", "c"]);
  });

  it("never emits an id twice, even if the server returns a local-looking id", () => {
    // Ids become React keys, so a duplicate is a rendering bug rather than cosmetic.
    const id = `${LOCAL_ID_PREFIX}dup`;
    const local = msg({ id });
    const merged = mergeThreadMessages([...server, local], [...server, local]);
    expect(merged.map((m) => m.id)).toEqual(["a", "b", id]);
    expect(new Set(merged.map((m) => m.id)).size).toBe(merged.length);
  });

  it("handles empty inputs", () => {
    expect(mergeThreadMessages([], [])).toEqual([]);
    expect(mergeThreadMessages(server, [])).toBe(server);
    const local = msg({ id: `${LOCAL_ID_PREFIX}only` });
    expect(mergeThreadMessages([], [local]).map((m) => m.id)).toEqual([
      `${LOCAL_ID_PREFIX}only`,
    ]);
  });
});

describe("awaitingReply", () => {
  const NOW = Date.parse("2026-08-18T12:00:00.000Z");

  it("is true when the customer spoke last and nobody handled it", () => {
    const [c] = buildConversations([msg({ id: "a" })], NOW);
    expect(c.awaitingReply).toBe(true);
  });

  it("is false once that inbound message is marked handled", () => {
    const [c] = buildConversations(
      [msg({ id: "a", handled_at: "2026-08-18T09:00:00.000Z" })],
      NOW,
    );
    expect(c.awaitingReply).toBe(false);
    // The thread state is unchanged — only the action on it is.
    expect(c.lastDirection).toBe("inbound");
  });

  it("is true again when a NEWER inbound message arrives after a dismissal", () => {
    const [c] = buildConversations(
      [
        msg({
          id: "a",
          sent_at: "2026-08-01T10:00:00.000Z",
          handled_at: "2026-08-01T11:00:00.000Z",
        }),
        msg({ id: "b", sent_at: "2026-08-17T10:00:00.000Z" }),
      ],
      NOW,
    );
    expect(c.awaitingReply).toBe(true);
  });

  it("is false when we spoke last, handled or not", () => {
    const outbound = msg({
      id: "b",
      direction: "outbound",
      to_number: "+447111111111",
      sent_at: "2026-08-17T10:00:00.000Z",
    });
    const [replied] = buildConversations(
      [msg({ id: "a", sent_at: "2026-08-16T10:00:00.000Z" }), outbound],
      NOW,
    );
    expect(replied.awaitingReply).toBe(false);
    // handled_at on an OUTBOUND row means nothing and must not change the answer.
    const [alsoReplied] = buildConversations(
      [
        msg({ id: "a", sent_at: "2026-08-16T10:00:00.000Z" }),
        { ...outbound, handled_at: "2026-08-17T11:00:00.000Z" },
      ],
      NOW,
    );
    expect(alsoReplied.awaitingReply).toBe(false);
  });
});

describe("deterministic newest-message ordering", () => {
  const NOW = Date.parse("2026-08-18T12:00:00.000Z");

  it("ties on sent_at are broken by id, not by incidental insertion order", () => {
    // Twilio's dateSent is only second-resolution, so an exact tie between an
    // already-dismissed message and a genuinely new one is realistic. The two messages
    // below share a sent_at; "zzzzzzzz" is the lexicographically greater id, so the id
    // tiebreak must treat IT as the newest message regardless of which order the caller
    // happens to hand the array in (that order tracks the DB read, which carries no
    // ordering guarantee of its own once sent_at ties).
    const tie = "2026-08-18T10:00:00.000Z";
    const handled = msg({
      id: "aaaaaaaa",
      sent_at: tie,
      handled_at: "2026-08-18T09:00:00.000Z",
    });
    const unhandled = msg({ id: "zzzzzzzz", sent_at: tie, handled_at: null });

    const [byOneOrder] = buildConversations([unhandled, handled], NOW);
    expect(byOneOrder.awaitingReply).toBe(true);

    // Same two messages, reversed input order — the id tiebreak must give the SAME
    // answer either way, unlike a plain stable sort on sent_at alone (which would keep
    // whichever message is inserted last, wrongly making the answer depend on read order).
    const [reversedOrder] = buildConversations([handled, unhandled], NOW);
    expect(reversedOrder.awaitingReply).toBe(true);
  });

  it("a null sent_at message never wins the newest-message position", () => {
    // Untimestamped row (Twilio never set dateSent) placed LAST in the array — it must
    // sort OLDEST regardless, or a dismissed-but-untimestamped message could be mistaken
    // for the newest and hide a real unanswered message from awaitingReply.
    const [c] = buildConversations(
      [
        msg({
          id: "a",
          sent_at: "2026-08-17T10:00:00.000Z",
          handled_at: null,
        }),
        msg({ id: "z", sent_at: null, handled_at: "2026-08-01T00:00:00.000Z" }),
      ],
      NOW,
    );
    expect(c.lastAt).toBe("2026-08-17T10:00:00.000Z");
    expect(c.awaitingReply).toBe(true);
  });
});
