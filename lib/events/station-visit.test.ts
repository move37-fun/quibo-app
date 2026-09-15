import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppEvent } from "@/lib/events/store";

const saved: AppEvent[] = [];
let saveImpl: (e: AppEvent) => Promise<{ ok: boolean }> = async (e) => {
  saved.push(e);
  return { ok: true };
};

vi.mock("@/lib/events/store", () => ({
  getEventStore: () => ({ save: (e: AppEvent) => saveImpl(e) }),
}));

import {
  recordStationVisit,
  STATION_VISIT_EVENT,
  STATION_VISIT_SESSION,
} from "@/lib/events/station-visit";

beforeEach(() => {
  saved.length = 0;
  saveImpl = async (e) => {
    saved.push(e);
    return { ok: true };
  };
});

describe("recordStationVisit", () => {
  it("writes one station_viewed row carrying the lead and the station", async () => {
    await recordStationVisit("lead-1", "cis_documents");

    expect(saved).toHaveLength(1);
    expect(saved[0]).toEqual({
      type: STATION_VISIT_EVENT,
      sessionId: STATION_VISIT_SESSION,
      leadId: "lead-1",
      payload: { station: "cis_documents" },
    });
  });

  it("uses a sentinel session id that cannot be mistaken for a browser session", () => {
    // The column is NOT NULL and these rows have no session. The sentinel is what
    // a future reader excludes on; a qb_sid here would be a consent violation.
    expect(STATION_VISIT_SESSION).toBe("server:station-visit");
  });

  it("never throws when the store fails, so a render cannot break", async () => {
    saveImpl = async () => {
      throw new Error("supabase down");
    };

    await expect(
      recordStationVisit("lead-1", "questions"),
    ).resolves.toBeUndefined();
  });
});
