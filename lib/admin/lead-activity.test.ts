import { describe, expect, it } from "vitest";
import { buildLeadActivity } from "@/lib/admin/lead-activity";

describe("buildLeadActivity", () => {
  it("describes a reused reminder link as reused, not newly created", () => {
    const items = buildLeadActivity("lead-1", {
      notes: [],
      events: [],
      submissions: [],
      auditTrail: [
        {
          id: "reused",
          action: "upload_link_generated",
          outcome: "success",
          actorName: "Sam",
          createdAt: "2026-10-27T10:00:00Z",
          metadata: { via: "estimate_reminder", reused: true },
        },
      ],
    });
    expect(items[0].title).toBe("Reused an upload link");
  });
  it("shows only important actions and submissions in newest-first order", () => {
    const items = buildLeadActivity("lead-1", {
      notes: [
        {
          id: "note-1",
          body: "Called the lead",
          createdAt: "2026-10-01T10:00:00Z",
          authorName: "Alex",
        },
      ],
      auditTrail: [
        {
          id: "audit-1",
          action: "lead_owner_changed",
          outcome: "success",
          createdAt: "2026-10-01T12:00:00Z",
          actorName: "Sam",
          metadata: {},
        },
      ],
      events: [
        {
          id: "event-1",
          type: "filing_route_chosen",
          created_at: "2026-10-01T11:00:00Z",
          payload: { route: "online" },
        },
      ],
      submissions: [
        {
          id: "submission-1",
          source: "questions",
          profileId: "profile-1",
          submittedAt: "2026-10-01T09:00:00Z",
          entries: [
            { type: "vehicle", vehicleId: "v1", label: "Transit", kind: "van" },
          ],
        },
      ],
    });

    expect(items.map(({ kind }) => kind)).toEqual([
      "admin",
      "event",
      "note",
      "submission",
    ]);
    expect(items[1]).toMatchObject({
      title: "Chose online filing",
      actor: "Customer",
    });
    expect(items[3]).toMatchObject({
      title: "Submitted answers",
      actor: "Customer",
      actorContext: "Signed-in customer",
      detail: "Question answers · 1 item recorded",
      href: "/admin/leads/lead-1?tab=activity#submission-submission-1",
      submission: {
        source: "questions",
        profileId: "profile-1",
        entries: [
          { type: "vehicle", vehicleId: "v1", label: "Transit", kind: "van" },
        ],
      },
    });
  });

  it("attributes customer submissions by source while keeping imports, staff and automation separate", () => {
    const sources = [
      "questions",
      "transaction",
      "capture",
      "meta_form",
      "unknown",
    ];
    const items = buildLeadActivity("lead-1", {
      customerName: "  Riley Smith  ",
      notes: [
        { id: "n1", body: "Called", authorName: "Alex", createdAt: null },
      ],
      auditTrail: [
        {
          id: "auto",
          action: "categorise_proposed",
          outcome: "success",
          actorName: "system:auto-pipeline",
          isAutomation: true,
          createdAt: null,
        },
        {
          id: "staff",
          action: "categorise_proposed",
          outcome: "success",
          actorName: "Sam",
          createdAt: null,
        },
        {
          id: "missing",
          action: "statements_parsed",
          outcome: "success",
          actorName: null,
          createdAt: null,
        },
      ],
      events: [
        { id: "e1", type: "filing_route_chosen", payload: { route: "post" } },
      ],
      submissions: [
        ...sources.map((source) => ({
          id: source,
          source,
          profileId: null,
          submittedAt: "2026-10-07T09:00:00Z",
          entries: [],
        })),
        {
          id: "signed",
          source: "questions",
          profileId: "p1",
          submittedAt: "2026-10-07T09:00:00Z",
          entries: [],
        },
      ],
    });
    const byId = (id: string) => items.find((item) => item.id === id);
    for (const source of ["questions", "transaction"]) {
      expect(byId(`submission:${source}`)).toMatchObject({
        actor: "Riley Smith",
        actorType: "customer",
        actorContext: "Customer · Via private link",
        submission: { profileId: null },
      });
    }
    expect(byId("submission:signed")).toMatchObject({
      actor: "Riley Smith",
      actorContext: "Signed-in customer",
    });
    expect(byId("submission:capture")).toMatchObject({
      actor: "Riley Smith",
      actorContext: "Customer · Via calculator",
    });
    expect(byId("submission:meta_form")).toMatchObject({
      actor: "Import",
      actorContext: "Imported lead form",
      title: "Imported answers",
    });
    expect(byId("submission:unknown")).toMatchObject({
      actor: "Unknown actor",
      actorContext: "Unknown source",
    });
    expect(byId("event:e1")).toMatchObject({
      actor: "Riley Smith",
      actorContext: "Customer",
    });
    expect(byId("audit:auto")).toMatchObject({
      actor: "Automatic processing",
      actorType: "automation",
    });
    expect(byId("audit:staff")).toMatchObject({
      actor: "Sam",
      actorType: "staff",
    });
    expect(byId("audit:missing")).toMatchObject({
      actor: "Unknown admin",
      actorType: "unknown",
    });
    expect(byId("note:n1")).toMatchObject({ actor: "Alex" });
  });

  it("uses Customer when the case has no usable name", () => {
    for (const customerName of [undefined, null, "", "  "]) {
      const items = buildLeadActivity("lead-1", {
        customerName,
        notes: [],
        auditTrail: [],
        events: [],
        submissions: [
          {
            id: "s1",
            source: "questions",
            profileId: null,
            submittedAt: "2026-10-07T09:00:00Z",
            entries: [],
          },
        ],
      });
      expect(items[0]).toMatchObject({
        actor: "Customer",
        actorContext: "Customer · Via private link",
      });
    }
  });

  it("shows safe, useful detail without exposing arbitrary event or audit payloads", () => {
    const items = buildLeadActivity("lead-1", {
      notes: [],
      auditTrail: [
        {
          id: "audit-1",
          action: "message_sent",
          outcome: "success",
          createdAt: "2026-10-01T12:00:00Z",
          actorName: "Sam",
          metadata: {
            channel: "whatsapp",
            to: "+447700900000",
            body: "private",
          },
        },
      ],
      events: [
        {
          id: "event-1",
          type: "filing_route_chosen",
          created_at: "2026-10-01T11:00:00Z",
          payload: { route: "post", email: "private@example.com" },
        },
      ],
      submissions: [],
    });

    expect(items[0]).toMatchObject({
      title: "Sent WhatsApp message",
      detail: "WhatsApp message sent successfully.",
    });
    expect(items[1]).toMatchObject({ title: "Chose paper post" });
    expect(JSON.stringify(items)).not.toContain("private");
    expect(JSON.stringify(items)).not.toContain("+447700900000");
  });

  it("filters routine analytics and non-lead admin events", () => {
    const items = buildLeadActivity("lead-1", {
      notes: [],
      auditTrail: [
        {
          id: "audit-1",
          action: "signed_in",
          outcome: "success",
          createdAt: "2026-10-01T12:00:00Z",
          actorName: "Alex",
        },
        {
          id: "audit-2",
          action: "lead_owner_changed",
          outcome: "denied",
          createdAt: "2026-10-01T10:00:00Z",
          actorName: "Alex",
        },
      ],
      events: [
        { id: "page", type: "page_view", created_at: "2026-10-01T14:00:00Z" },
        {
          id: "station",
          type: "station_viewed",
          created_at: "2026-10-01T13:00:00Z",
        },
        { id: "calc", type: "calc_done", created_at: "2026-10-01T11:00:00Z" },
        {
          id: "consent",
          type: "consent_choice",
          created_at: "2026-10-01T09:00:00Z",
        },
      ],
      submissions: [],
    });

    expect(items.map(({ id }) => id)).toEqual(["audit:audit-2"]);
    expect(items[0]).toMatchObject({ outcome: "denied" });
  });
});

it("keeps staff with a reserved display name separate from recorded automation", () => {
  const items = buildLeadActivity("lead-1", {
    notes: [],
    events: [],
    submissions: [],
    auditTrail: [
      {
        id: "staff",
        action: "categorise_proposed",
        outcome: "success",
        actorName: "system:auto-pipeline",
        isAutomation: false,
        createdAt: null,
      },
    ],
  });
  expect(items[0]).toMatchObject({
    actor: "system:auto-pipeline",
    actorType: "staff",
  });
});
