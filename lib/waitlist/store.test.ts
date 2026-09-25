import { describe, expect, it } from "vitest";
import { MemoryWaitlistStore } from "./store";

async function reviewOrThrow(store: MemoryWaitlistStore, leadId: string) {
  const review = await store.reviewCase(leadId);
  if (!review) throw new Error(`Missing review case for ${leadId}`);
  return review;
}

describe("waitlist membership and invitations", () => {
  it("enrols an existing lead exactly once and preserves the 50% offer", async () => {
    const store = new MemoryWaitlistStore();
    store.seed({
      id: "lead_1",
      name: "Pat Jones",
      mobile: "+447700900001",
      email: "Pat@Example.com",
      declaredMonthlyPay: 3000,
    });

    expect(await store.enrollExisting("lead_1", "waitlist-2026-09-v1")).toBe(
      true,
    );
    expect(await store.enrollExisting("lead_1", "waitlist-2026-09-v1")).toBe(
      false,
    );
    expect(await store.offerFor("lead_1")).toEqual({
      kind: "member",
      percent: 50,
    });
    expect(await store.summary()).toEqual({
      pending: 1,
      sending: 0,
      sent: 0,
      held: 0,
    });
  });

  it("claims pending leads once, records a confirmed send, and never reclaims it", async () => {
    const store = new MemoryWaitlistStore();
    store.seed({
      id: "lead_2",
      name: "Sam Jones",
      mobile: "+447700900002",
      email: "sam@example.com",
      declaredMonthlyPay: 2500,
    });
    await store.enrollExisting("lead_2", "waitlist-2026-09-v1");

    const [claim] = await store.claimBatch(20);
    expect([claim]).toMatchObject([
      {
        id: "lead_2",
        name: "Sam Jones",
        mobile: "+447700900002",
        email: "sam@example.com",
        declaredMonthlyPay: 2500,
      },
    ]);
    expect(await store.claimBatch(20)).toEqual([]);
    expect(await store.markSent("lead_2", "SM123", claim.claimedAt)).toBe(true);
    expect(await store.markSent("lead_2", "SM456", claim.claimedAt)).toBe(
      false,
    );
    expect(await store.claimBatch(20)).toEqual([]);
    expect(await store.summary()).toEqual({
      pending: 0,
      sending: 0,
      sent: 1,
      held: 0,
    });
  });

  it("holds an uncertain send until explicit staff review", async () => {
    const store = new MemoryWaitlistStore();
    store.seed({
      id: "lead_3",
      name: "Lee Jones",
      mobile: "+447700900003",
      email: "lee@example.com",
      declaredMonthlyPay: 2000,
    });
    await store.enrollExisting("lead_3", "waitlist-2026-09-v1");

    await store.markHeld("lead_3", "transport_uncertain", "not_claimed");
    expect(await store.summary()).toMatchObject({ pending: 1, held: 0 });
    const [claim] = await store.claimBatch(1);
    await store.markHeld("lead_3", "transport_uncertain", claim.claimedAt);
    expect(await store.claimBatch(1)).toEqual([]);
    expect(await store.summary()).toMatchObject({ pending: 0, held: 1 });
    expect(
      await store.releaseForRetry(
        "lead_3",
        await reviewOrThrow(store, "lead_3"),
      ),
    ).toBe(true);
    expect(await store.claimBatch(1)).toHaveLength(1);
  });

  it("shows unresolved sending cases and lets staff confirm delivery without another send", async () => {
    const store = new MemoryWaitlistStore();
    store.registerNew({
      id: "lead_4",
      name: "Alex Jones",
      mobile: "+447700900004",
      email: "alex@example.com",
      declaredMonthlyPay: 2100,
      noticeVersion: "waitlist-2026-09-v1",
    });
    await store.claimBatch(1);
    expect(await store.reviewQueue(10)).toMatchObject([
      { id: "lead_4", status: "sending" },
    ]);
    expect(
      await store.confirmSentAfterReview(
        "lead_4",
        "SM123",
        await reviewOrThrow(store, "lead_4"),
      ),
    ).toBe(true);
    expect(await store.claimBatch(1)).toEqual([]);
    expect(await store.reviewQueue(10)).toEqual([]);
  });

  it("refuses a stale review after another reviewer released and reclaimed the invitation", async () => {
    const store = new MemoryWaitlistStore();
    store.registerNew({
      id: "lead_5",
      name: "Robin",
      mobile: "+447712345678",
      email: "robin@example.com",
      declaredMonthlyPay: 2000,
      noticeVersion: "waitlist-2026-09-v1",
    });
    const [claim] = await store.claimBatch(1);
    await store.markHeld("lead_5", "send_unconfirmed", claim.claimedAt);
    const reviewed = await reviewOrThrow(store, "lead_5");
    expect(await store.releaseForRetry("lead_5", reviewed)).toBe(true);
    await store.claimBatch(1);
    expect(await store.releaseForRetry("lead_5", reviewed)).toBe(false);
    expect(
      await store.confirmSentAfterReview("lead_5", "SM123", reviewed),
    ).toBe(false);
    expect(await store.summary()).toMatchObject({ pending: 0, sending: 1 });
  });

  it("does not let an old sender change a claim after staff retries it", async () => {
    const store = new MemoryWaitlistStore();
    store.registerNew({
      id: "lead_6",
      name: "A",
      mobile: "+447700900001",
      email: "a@example.com",
      declaredMonthlyPay: 3000,
      noticeVersion: "waitlist-2026-09-v1",
    });
    const [firstClaim] = await store.claimBatch(1);
    const firstReview = await reviewOrThrow(store, "lead_6");
    expect(await store.releaseForRetry("lead_6", firstReview)).toBe(true);
    const [secondClaim] = await store.claimBatch(1);
    expect(secondClaim.claimedAt).not.toBe(firstClaim.claimedAt);
    expect(await store.markSent("lead_6", "SMold", firstClaim.claimedAt)).toBe(
      false,
    );
    await store.markHeld("lead_6", "old_failure", firstClaim.claimedAt);
    expect((await store.reviewCase("lead_6"))?.status).toBe("sending");
    expect(await store.markSent("lead_6", "SMnew", secondClaim.claimedAt)).toBe(
      true,
    );
  });
});
