import { describe, expect, it } from "vitest";
import type { WaMessage } from "@/lib/whatsapp/thread";
import {
  awaitingReplyCount,
  buildActionQueue,
  buildFailedPayments,
  buildStaleNoDocs,
  buildStatusDrift,
  buildUnansweredInbound,
  leadLabel,
  type QueueLeadRow,
  type QueuePaymentRow,
  STALE_DOCS_DAYS,
} from "./action-queue";

const NOW = Date.parse("2026-07-28T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

/** ISO timestamp `days` before NOW. */
function daysAgo(days: number): string {
  return new Date(NOW - days * DAY_MS).toISOString();
}

function lead(over: Partial<QueueLeadRow> & { id: string }): QueueLeadRow {
  return {
    name: null,
    email: null,
    mobile: null,
    status: "new",
    created_at: daysAgo(1),
    ...over,
  };
}

function msg(over: Partial<WaMessage> & { id: string }): WaMessage {
  return {
    lead_id: null,
    direction: "inbound",
    channel: "whatsapp",
    from_number: "+447700900001",
    to_number: "+447728327316",
    body: "hello",
    status: "received",
    sent_at: daysAgo(1),
    handled_at: null,
    ...over,
  };
}

describe("leadLabel", () => {
  it("prefers name, then email, then mobile", () => {
    expect(
      leadLabel({ id: "a", name: "Dave", email: "d@x.com", mobile: "+44770" }),
    ).toBe("Dave");
    expect(leadLabel({ id: "a", email: "d@x.com", mobile: "+44770" })).toBe(
      "d@x.com",
    );
    expect(leadLabel({ id: "a", mobile: "+44770" })).toBe("+44770");
  });

  it("falls back to a short id when nothing is printable", () => {
    expect(leadLabel({ id: "abcdef1234567890" })).toBe("Lead abcdef12");
  });

  it("treats whitespace-only fields as absent", () => {
    // An imported CSV yields "" and "  " far more often than null.
    expect(leadLabel({ id: "abcdef1234567890", name: "  ", email: "" })).toBe(
      "Lead abcdef12",
    );
  });
});

describe("buildUnansweredInbound", () => {
  it("lists threads whose last message is inbound", () => {
    const items = buildUnansweredInbound(
      [
        msg({ id: "1", from_number: "+4477001", sent_at: daysAgo(2) }),
        // Answered: outbound came after the inbound.
        msg({ id: "2", from_number: "+4477002", sent_at: daysAgo(3) }),
        msg({
          id: "3",
          direction: "outbound",
          to_number: "+4477002",
          sent_at: daysAgo(1),
        }),
      ],
      NOW,
    );
    expect(items.map((i) => i.title)).toEqual(["+4477001"]);
  });

  it("sorts the longest-unanswered first", () => {
    const items = buildUnansweredInbound(
      [
        msg({ id: "1", from_number: "+4477001", sent_at: daysAgo(1) }),
        msg({ id: "2", from_number: "+4477002", sent_at: daysAgo(9) }),
        msg({ id: "3", from_number: "+4477003", sent_at: daysAgo(4) }),
      ],
      NOW,
    );
    expect(items.map((i) => i.title)).toEqual([
      "+4477002",
      "+4477003",
      "+4477001",
    ]);
  });

  it("flags a closed 24h window, because that changes what a reply can be", () => {
    // Outside the window Twilio refuses free-form replies and a template is
    // required — which is not built. The admin needs to know before opening it.
    const stale = buildUnansweredInbound(
      [msg({ id: "1", sent_at: daysAgo(3) })],
      NOW,
    );
    expect(stale[0].flag).toBe("24h window closed");

    const fresh = buildUnansweredInbound(
      [msg({ id: "1", sent_at: new Date(NOW - 60 * 60 * 1000).toISOString() })],
      NOW,
    );
    expect(fresh[0].flag).toBeUndefined();
  });

  it("points at the inbox, since a thread may have no matched lead", () => {
    const items = buildUnansweredInbound([msg({ id: "1" })], NOW);
    expect(items[0].href).toBe("/admin/whatsapp");
    expect(items[0].leadId).toBeNull();
  });

  it("is empty when there are no messages", () => {
    expect(buildUnansweredInbound([], NOW)).toEqual([]);
  });
});

describe("buildStatusDrift", () => {
  const docs = new Set(["l1"]);
  const decls = new Set(["l2"]);

  it("flags leads with an artefact still sitting before docs_received", () => {
    const items = buildStatusDrift(
      [
        lead({ id: "l1", status: "new" }),
        lead({ id: "l2", status: "contacted" }),
      ],
      docs,
      decls,
    );
    expect(items.map((i) => i.leadId)).toEqual(["l1", "l2"]);
  });

  it("ignores leads whose status already acknowledges the paperwork", () => {
    for (const status of ["docs_received", "ready_to_file", "filed"]) {
      expect(
        buildStatusDrift([lead({ id: "l1", status })], docs, decls),
      ).toEqual([]);
    }
  });

  it("does not chase a dead lead despite `dead` trailing the pipeline array", () => {
    // The index trap: `dead` is authored after refund_received, so a naive
    // comparison would classify it as early-stage and chase a lost lead forever.
    expect(
      buildStatusDrift([lead({ id: "l1", status: "dead" })], docs, decls),
    ).toEqual([]);
  });

  it("ignores leads with no artefact at all", () => {
    expect(
      buildStatusDrift([lead({ id: "other", status: "new" })], docs, decls),
    ).toEqual([]);
  });

  it("names which artefact arrived, and the stale status", () => {
    const [item] = buildStatusDrift(
      [lead({ id: "l1", status: "new" })],
      docs,
      decls,
    );
    expect(item.detail).toBe('Documents on file, status still "New"');
    const [decl] = buildStatusDrift(
      [lead({ id: "l2", status: "new" })],
      docs,
      decls,
    );
    expect(decl.detail).toBe('Declaration on file, status still "New"');
  });

  it("links to the lead so the status can be fixed there", () => {
    const [item] = buildStatusDrift([lead({ id: "l1" })], docs, decls);
    expect(item.href).toBe("/admin/leads/l1");
  });
});

describe("buildStaleNoDocs", () => {
  const noDocs = new Set<string>();

  it("does not fire on the threshold day itself", () => {
    // Strictly greater than: a lead exactly N days old is not yet overdue, so the
    // queue does not pop an item the instant the clock ticks over.
    const exactly = buildStaleNoDocs(
      [lead({ id: "l1", created_at: daysAgo(STALE_DOCS_DAYS) })],
      noDocs,
      NOW,
    );
    expect(exactly).toEqual([]);

    const justPast = buildStaleNoDocs(
      [lead({ id: "l1", created_at: daysAgo(STALE_DOCS_DAYS + 0.5) })],
      noDocs,
      NOW,
    );
    expect(justPast).toHaveLength(1);
  });

  it("excludes leads that already uploaded something", () => {
    expect(
      buildStaleNoDocs(
        [lead({ id: "l1", created_at: daysAgo(30) })],
        new Set(["l1"]),
        NOW,
      ),
    ).toEqual([]);
  });

  it("excludes finished and lost leads", () => {
    // Nothing is owed on a filed, refunded, or dead lead.
    for (const status of ["filed", "refund_received", "dead"]) {
      expect(
        buildStaleNoDocs(
          [lead({ id: "l1", status, created_at: daysAgo(30) })],
          noDocs,
          NOW,
        ),
      ).toEqual([]);
    }
  });

  it("still chases mid-pipeline leads", () => {
    for (const status of [
      "new",
      "contacted",
      "docs_requested",
      "ready_to_file",
    ]) {
      expect(
        buildStaleNoDocs(
          [lead({ id: "l1", status, created_at: daysAgo(30) })],
          noDocs,
          NOW,
        ),
      ).toHaveLength(1);
    }
  });

  it("skips leads with no capture date rather than guessing one", () => {
    expect(
      buildStaleNoDocs([lead({ id: "l1", created_at: null })], noDocs, NOW),
    ).toEqual([]);
  });

  it("sorts the longest-waiting first and reports the age", () => {
    const items = buildStaleNoDocs(
      [
        lead({ id: "young", created_at: daysAgo(8) }),
        lead({ id: "old", created_at: daysAgo(40) }),
      ],
      noDocs,
      NOW,
    );
    expect(items.map((i) => i.leadId)).toEqual(["old", "young"]);
    expect(items[0].detail).toBe("No documents after 40 days");
  });

  it("honours an overridden threshold", () => {
    const rows = [lead({ id: "l1", created_at: daysAgo(3) })];
    expect(buildStaleNoDocs(rows, noDocs, NOW)).toEqual([]);
    expect(buildStaleNoDocs(rows, noDocs, NOW, 1)).toHaveLength(1);
  });
});

describe("buildFailedPayments", () => {
  function payment(over: Partial<QueuePaymentRow> & { id: string }) {
    return {
      lead_id: "l1",
      status: "failed",
      last_error: "card_declined",
      created_at: daysAgo(2),
      ...over,
    } satisfies QueuePaymentRow;
  }
  const labels = new Map([["l1", "Dave"]]);

  it("selects only failed charges", () => {
    const items = buildFailedPayments(
      [
        payment({ id: "p1" }),
        payment({ id: "p2", status: "succeeded" }),
        payment({ id: "p3", status: "mandate_pending" }),
      ],
      labels,
    );
    expect(items.map((i) => i.id)).toEqual(["pay:p1"]);
  });

  it("surfaces the decline code, which carries no PII", () => {
    const [item] = buildFailedPayments([payment({ id: "p1" })], labels);
    expect(item.flag).toBe("card_declined");
    expect(item.title).toBe("Dave");
  });

  it("degrades gracefully for a payment with no matched lead", () => {
    const [item] = buildFailedPayments(
      [payment({ id: "p1", lead_id: null })],
      labels,
    );
    expect(item.title).toBe("Unmatched payment");
    expect(item.href).toBe("/admin/payments");
  });
});

describe("buildActionQueue", () => {
  const base = {
    leads: [],
    docsLeadIds: new Set<string>(),
    declarationLeadIds: new Set<string>(),
    payments: [],
    messages: [],
    now: NOW,
  };

  it("returns nothing to do when everything is clear", () => {
    const q = buildActionQueue(base);
    expect(q.groups).toEqual([]);
    expect(q.total).toBe(0);
  });

  it("drops empty groups rather than rendering a zero", () => {
    const q = buildActionQueue({
      ...base,
      leads: [lead({ id: "l1", created_at: daysAgo(30) })],
    });
    expect(q.groups.map((g) => g.key)).toEqual(["stale"]);
    expect(q.total).toBe(1);
  });

  it("orders groups by urgency, with waiting customers first", () => {
    const q = buildActionQueue({
      ...base,
      leads: [
        lead({ id: "l1", status: "new", created_at: daysAgo(30) }),
        lead({ id: "l2", status: "new", created_at: daysAgo(30) }),
      ],
      docsLeadIds: new Set(["l2"]),
      payments: [
        {
          id: "p1",
          lead_id: "l1",
          status: "failed",
          last_error: "card_declined",
          created_at: daysAgo(1),
        },
      ],
      messages: [msg({ id: "m1", sent_at: daysAgo(2) })],
    });
    // A customer awaiting a reply outranks bookkeeping.
    expect(q.groups.map((g) => g.key)).toEqual([
      "unanswered",
      "failed_payments",
      "drift",
      "stale",
    ]);
    // l2 has docs so it drifts; l1 has none so it is stale. No lead in both.
    expect(q.total).toBe(4);
  });

  it("counts a lead once per reason, not once overall", () => {
    // A drifting lead is not also stale (it has docs), which is what keeps the
    // total from double-counting the same row.
    const q = buildActionQueue({
      ...base,
      leads: [lead({ id: "l1", status: "new", created_at: daysAgo(30) })],
      docsLeadIds: new Set(["l1"]),
    });
    expect(q.groups.map((g) => g.key)).toEqual(["drift"]);
    expect(q.total).toBe(1);
  });
});

describe("awaitingReplyCount", () => {
  /** An action-queue input with only the messages populated. */
  function queueInput(messages: WaMessage[]) {
    return {
      leads: [],
      docsLeadIds: new Set<string>(),
      declarationLeadIds: new Set<string>(),
      payments: [],
      messages,
      now: NOW,
    };
  }

  const oneWaiting = [
    // Waiting: the customer spoke last.
    msg({ id: "1", from_number: "+4477001", sent_at: daysAgo(2) }),
    // Answered: outbound came after the inbound.
    msg({ id: "2", from_number: "+4477002", sent_at: daysAgo(3) }),
    msg({
      id: "3",
      direction: "outbound",
      to_number: "+4477002",
      sent_at: daysAgo(1),
    }),
  ];

  it("counts exactly what buildUnansweredInbound lists", () => {
    expect(awaitingReplyCount(oneWaiting, NOW)).toBe(1);
    expect(awaitingReplyCount(oneWaiting, NOW)).toBe(
      buildUnansweredInbound(oneWaiting, NOW).length,
    );
  });

  it("agrees with the action queue's unanswered group", () => {
    const queue = buildActionQueue(queueInput(oneWaiting));
    const group = queue.groups.find((g) => g.key === "unanswered");
    expect(awaitingReplyCount(oneWaiting, NOW)).toBe(group?.items.length ?? 0);
  });

  it("is 0 when every thread is answered — the group is dropped entirely", () => {
    const allAnswered = [
      msg({ id: "1", from_number: "+4477002", sent_at: daysAgo(3) }),
      msg({
        id: "2",
        direction: "outbound",
        to_number: "+4477002",
        sent_at: daysAgo(1),
      }),
    ];
    const queue = buildActionQueue(queueInput(allAnswered));
    // Empty groups are dropped, so there is no group to read a length off.
    expect(queue.groups.find((g) => g.key === "unanswered")).toBeUndefined();
    expect(awaitingReplyCount(allAnswered, NOW)).toBe(0);
  });

  it("is 0 for no messages at all", () => {
    expect(awaitingReplyCount([], NOW)).toBe(0);
  });

  it("does not count a thread whose newest inbound message is handled", () => {
    const handled = [
      msg({
        id: "1",
        from_number: "+4477001",
        sent_at: daysAgo(2),
        handled_at: daysAgo(1),
      }),
    ];
    expect(awaitingReplyCount(handled, NOW)).toBe(0);
    // The badge and the overview's queue must agree, always.
    const queue = buildActionQueue(queueInput(handled));
    expect(queue.groups.find((g) => g.key === "unanswered")).toBeUndefined();
  });

  it("counts it again once a newer inbound message arrives", () => {
    const reopened = [
      msg({
        id: "1",
        from_number: "+4477001",
        sent_at: daysAgo(30),
        handled_at: daysAgo(29),
      }),
      msg({ id: "2", from_number: "+4477001", sent_at: daysAgo(1) }),
    ];
    expect(awaitingReplyCount(reopened, NOW)).toBe(1);
  });

  it("still counts a closed-window thread that nobody has handled", () => {
    // The whole point: a 41-day-old unanswered message is unanswerable on WhatsApp but
    // is still work, so only an explicit dismissal may clear it.
    const stale = [
      msg({ id: "1", from_number: "+4477001", sent_at: daysAgo(41) }),
    ];
    expect(awaitingReplyCount(stale, NOW)).toBe(1);
  });
});
