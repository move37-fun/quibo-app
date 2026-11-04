import { describe, expect, it } from "vitest";
import {
  buildAdminChatFixtures,
  CHAT_FIXTURE_SID_PREFIX,
} from "./admin-chat-fixtures.mjs";
import { CAST, FIXTURE_TAG } from "./cohort.mjs";

const members = CAST.slice(0, 12);
const leads = members.map((member, index) => ({
  id: `fixture-${index}`,
  email: member.email,
  mobile: member.mobile,
  campaign: FIXTURE_TAG,
}));

describe("admin chat fixtures", () => {
  it("creates repeatable conversations with both open and closed reply windows", () => {
    const now = new Date("2026-11-04T12:00:00.000Z");
    const rows = buildAdminChatFixtures(members, leads, now);
    const rerun = buildAdminChatFixtures(members, leads, now);

    expect(rows).toEqual(rerun);
    expect(rows).toHaveLength(48);
    expect(new Set(rows.map((row) => row.twilio_sid)).size).toBe(48);
    expect(
      rows.every((row) => row.twilio_sid.startsWith(CHAT_FIXTURE_SID_PREFIX)),
    ).toBe(true);
    expect(
      rows.every(
        (row) =>
          row.from_number?.startsWith("+447700900") ||
          row.to_number?.startsWith("+447700900"),
      ),
    ).toBe(true);
    expect(new Set(rows.map((row) => row.lead_id)).size).toBe(12);
    expect(new Set(rows.map((row) => row.channel))).toEqual(
      new Set(["whatsapp", "sms"]),
    );
    expect(rows.some((row) => row.status === "failed")).toBe(true);
    expect(rows.some((row) => row.handled_at !== null)).toBe(true);

    const lastMessages = rows.filter((row) => row.twilio_sid.endsWith(":3"));
    expect(
      lastMessages.some(
        (row) => now.getTime() - Date.parse(row.sent_at) < 24 * 60 * 60_000,
      ),
    ).toBe(true);
    expect(
      lastMessages.some(
        (row) => now.getTime() - Date.parse(row.sent_at) > 24 * 60 * 60_000,
      ),
    ).toBe(true);
    expect(new Set(lastMessages.map((row) => row.direction))).toEqual(
      new Set(["inbound", "outbound"]),
    );
  });

  it("refuses a lead outside the tagged cohort or with a changed number", () => {
    const now = new Date("2026-11-04T12:00:00.000Z");
    expect(() =>
      buildAdminChatFixtures(
        members,
        [{ ...leads[0], campaign: null }, ...leads.slice(1)],
        now,
      ),
    ).toThrow(/fixture lead/);
    expect(() =>
      buildAdminChatFixtures(
        members,
        [{ ...leads[0], mobile: "+447700900999" }, ...leads.slice(1)],
        now,
      ),
    ).toThrow(/fixture lead/);
  });
});
