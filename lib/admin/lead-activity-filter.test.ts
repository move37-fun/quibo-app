import { describe, expect, it } from "vitest";
import { buildLeadActivity } from "./lead-activity";
import {
  DEFAULT_ACTIVITY_FILTERS,
  filterLeadActivity,
} from "./lead-activity-filter";

const items = buildLeadActivity("lead-1", {
  customerName: "Riley Smith",
  notes: [
    {
      id: "note",
      body: "Called about missing statements",
      authorName: "Alex",
      createdAt: "2026-10-01T09:00:00Z",
    },
    { id: "undated", body: "Undated note", authorName: "Sam", createdAt: null },
  ],
  auditTrail: [
    {
      id: "auto",
      action: "categorise_proposed",
      outcome: "success",
      actorName: "system:auto-pipeline",
      isAutomation: true,
      createdAt: "2026-10-01T23:30:00Z",
    },
    {
      id: "staff",
      action: "message_sent",
      outcome: "failed",
      actorName: "Automatic processing",
      createdAt: "2026-10-02T09:00:00Z",
    },
    {
      id: "denied",
      action: "file_opened",
      outcome: "denied",
      actorName: "Sam",
      createdAt: "2026-10-03T09:00:00Z",
    },
  ],
  events: [
    {
      id: "post",
      type: "filing_route_chosen",
      payload: { route: "post" },
      created_at: "2026-10-02T10:00:00Z",
    },
  ],
  submissions: [
    {
      id: "answers",
      source: "questions",
      profileId: null,
      submittedAt: "2026-10-02T11:00:00Z",
      entries: [
        {
          type: "capture",
          questionId: "capture.monthly_pay",
          prompt: "Monthly pay",
          value: 2800,
          questionVersion: "1",
          unit: "GBP_per_month_net_of_CIS",
        },
        { type: "vehicle", vehicleId: "van", label: "Transit", kind: "van" },
      ],
    },
    {
      id: "import",
      source: "meta_form",
      profileId: null,
      submittedAt: "2026-10-02T12:00:00Z",
      entries: [],
    },
  ],
});
const ids = (result: ReturnType<typeof filterLeadActivity>) =>
  result.map(({ item }) => item.id);

describe("filterLeadActivity", () => {
  it("preserves order and includes undated items with no filters", () => {
    expect(ids(filterLeadActivity(items, DEFAULT_ACTIVITY_FILTERS))).toEqual(
      items.map((item) => item.id),
    );
  });
  it("matches all keywords across actors, context and formatted hidden answer values", () => {
    const result = filterLeadActivity(items, {
      ...DEFAULT_ACTIVITY_FILTERS,
      query: "  RILEY   transit  ",
    });
    expect(ids(result)).toEqual(["submission:answers"]);
    expect(result[0].matchingAnswers).toBe(true);
    expect(
      ids(
        filterLeadActivity(items, {
          ...DEFAULT_ACTIVITY_FILTERS,
          query: "£2,800.00 monthly",
        }),
      ),
    ).toEqual(["submission:answers"]);
    expect(
      ids(
        filterLeadActivity(items, {
          ...DEFAULT_ACTIVITY_FILTERS,
          query: "private link",
        }),
      ),
    ).toEqual(["submission:answers"]);
    expect(
      ids(
        filterLeadActivity(items, {
          ...DEFAULT_ACTIVITY_FILTERS,
          query: "alex missing",
        }),
      ),
    ).toEqual(["note:note"]);
    expect(
      filterLeadActivity(items, {
        ...DEFAULT_ACTIVITY_FILTERS,
        query: "nonexistent",
      }),
    ).toEqual([]);
  });
  it("combines type, actor, outcome, search and an inclusive UK date range", () => {
    expect(
      ids(
        filterLeadActivity(items, {
          query: "Sam",
          kind: "admin",
          actorType: "staff",
          outcome: "denied",
          from: "2026-10-03",
          to: "2026-10-03",
        }),
      ),
    ).toEqual(["audit:denied"]);
    expect(
      filterLeadActivity(items, {
        ...DEFAULT_ACTIVITY_FILTERS,
        actorType: "customer",
        outcome: "failed",
      }),
    ).toEqual([]);
  });
  it("uses recorded actor types even when a staff name equals an automation label", () => {
    expect(
      ids(
        filterLeadActivity(items, {
          ...DEFAULT_ACTIVITY_FILTERS,
          actorType: "automation",
        }),
      ),
    ).toEqual(["audit:auto"]);
    expect(
      ids(
        filterLeadActivity(items, {
          ...DEFAULT_ACTIVITY_FILTERS,
          actorType: "import",
        }),
      ),
    ).toEqual(["submission:import"]);
    expect(
      ids(
        filterLeadActivity(items, {
          ...DEFAULT_ACTIVITY_FILTERS,
          actorType: "staff",
          outcome: "failed",
        }),
      ),
    ).toEqual(["audit:staff"]);
  });
  it("respects British summer time, excludes undated items only for date filters, and handles reversed ranges", () => {
    const result = filterLeadActivity(items, {
      ...DEFAULT_ACTIVITY_FILTERS,
      from: "2026-10-02",
      to: "2026-10-02",
    });
    expect(ids(result)).toContain("audit:auto");
    expect(ids(result)).not.toContain("note:note");
    expect(ids(result)).not.toContain("note:undated");
    expect(ids(result)).not.toContain("audit:denied");
    expect(
      filterLeadActivity(items, {
        ...DEFAULT_ACTIVITY_FILTERS,
        from: "2026-10-03",
        to: "2026-10-01",
      }),
    ).toEqual([]);
  });
});
