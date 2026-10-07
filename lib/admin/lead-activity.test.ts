import { describe, expect, it } from "vitest";
import { buildLeadActivity } from "@/lib/admin/lead-activity";

describe("buildLeadActivity", () => {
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
      actor: "Lead",
    });
    expect(items[3]).toMatchObject({
      title: "Submitted answers",
      actor: "Verified customer",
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
