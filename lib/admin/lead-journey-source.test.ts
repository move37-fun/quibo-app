import { describe, expect, it } from "vitest";
import { visitedStationsFrom } from "@/lib/admin/lead-journey-source";

describe("visitedStationsFrom", () => {
  it("normalizes legacy document visits into the shared Documents station", () => {
    const visited = visitedStationsFrom([
      { type: "station_viewed", payload: { station: "cis_documents" } },
      { type: "station_viewed", payload: { station: "ai_review" } },
      { type: "station_viewed", payload: { station: "bank_documents" } },
      { type: "station_viewed", payload: { station: "documents" } },
      { type: "station_viewed", payload: { station: "questions" } },
    ]);

    expect([...visited].sort()).toEqual(["documents", "questions"]);
  });

  it("de-duplicates repeat visits", () => {
    const visited = visitedStationsFrom([
      { type: "station_viewed", payload: { station: "questions" } },
      { type: "station_viewed", payload: { station: "questions" } },
    ]);

    expect(visited.size).toBe(1);
  });

  it("ignores every other event type", () => {
    const visited = visitedStationsFrom([
      { type: "lead_captured", payload: { station: "form" } },
      { type: "calc_done", payload: {} },
    ]);

    expect(visited.size).toBe(0);
  });

  // The payload is untyped JSON from the database. A malformed row is a bad row,
  // never a crashed admin page.
  it("survives missing, malformed and unknown payloads", () => {
    const visited = visitedStationsFrom([
      { type: "station_viewed" },
      { type: "station_viewed", payload: null },
      { type: "station_viewed", payload: "nope" },
      { type: "station_viewed", payload: { station: 42 } },
      { type: "station_viewed", payload: { station: "not_a_station" } },
    ]);

    expect(visited.size).toBe(0);
  });
});
