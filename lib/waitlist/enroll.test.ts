import { describe, expect, it, vi } from "vitest";
import { TAX_YEAR } from "@/config/tax-rates";
import type { Lead, LeadStore } from "@/lib/leads/store";
import { enrollWaitlist, parseWaitlistRequest } from "./enroll";
import { MemoryWaitlistStore, type WaitlistStore } from "./store";

const raw = {
  name: " Sam Smith ",
  mobile: " 07412 345678 ",
  email: " Sam@Example.com ",
  monthlyPay: "3,000",
  consent: true,
};

describe("waitlist request", () => {
  it("requires all four fields and positive monthly pay after CIS", () => {
    expect(parseWaitlistRequest(raw)).toMatchObject({
      name: "Sam Smith",
      mobile: "07412 345678",
      email: "Sam@Example.com",
      monthlyPay: 3000,
    });
    expect(parseWaitlistRequest({ ...raw, monthlyPay: "" })).toBeNull();
    expect(parseWaitlistRequest({ ...raw, monthlyPay: -1 })).toBeNull();
    expect(parseWaitlistRequest({ ...raw, name: "" })).toBeNull();
    expect(parseWaitlistRequest({ ...raw, consent: false })).toBeNull();
    expect(parseWaitlistRequest({ ...raw, consent: undefined })).toBeNull();
    expect(
      parseWaitlistRequest({ ...raw, email: "victim*@example.com" }),
    ).toBeNull();
  });

  it("accepts finite optional calculator figures and refuses malformed ones", () => {
    expect(
      parseWaitlistRequest({
        ...raw,
        estimateInputs: {
          cis: 8400,
          materials: 500,
          expenses: 1200,
          assetPurchases: 0,
        },
      })?.estimateInputs,
    ).toEqual({ cis: 8400, materials: 500, expenses: 1200, assetPurchases: 0 });
    expect(
      parseWaitlistRequest({ ...raw, estimateInputs: { cis: -1 } }),
    ).toBeNull();
    expect(
      parseWaitlistRequest({ ...raw, estimateInputs: { cis: "8,400" } }),
    ).toBeNull();
  });

  it("saves a new lead with the immutable offer and provisions privately", async () => {
    const saved: Lead[] = [];
    const provision = vi.fn(async () => ({
      account: true,
      token: "secret",
      link: "https://quibo.co.uk/upload/secret",
    }));
    const leadStore = {
      findLeadByEmail: async () => null,
      save: async (lead: Lead) => {
        saved.push(lead);
        return { ok: true, id: "lead-1" };
      },
    } as unknown as LeadStore;
    const input = parseWaitlistRequest(raw);
    if (!input) throw new Error("invalid fixture");
    const result = await enrollWaitlist(input, {
      leadStore,
      waitlistStore: {} as WaitlistStore,
      provision,
    });

    expect(result).toEqual({ newMembership: true, leadId: "lead-1" });
    expect(saved[0]).toMatchObject({
      name: "Sam Smith",
      mobile: "07412 345678",
      email: "Sam@Example.com",
      declaredMonthlyPay: 3000,
      taxYear: TAX_YEAR,
      taxYearSource: "assumed",
      waitlistDiscountPercent: 50,
      waitlistInviteStatus: "pending",
      whatsappOptIn: true,
    });
    expect(provision).toHaveBeenCalledWith({
      leadId: "lead-1",
      email: "Sam@Example.com",
      name: "Sam Smith",
    });
  });

  it("registers a new member in the local memory store too", async () => {
    const waitlistStore = new MemoryWaitlistStore();
    const leadStore = {
      findLeadByEmail: async () => null,
      save: async () => ({ ok: true, id: "lead-local" }),
    } as unknown as LeadStore;
    const input = parseWaitlistRequest(raw);
    if (!input) throw new Error("invalid fixture");
    await enrollWaitlist(input, {
      leadStore,
      waitlistStore,
      provision: async () => ({ account: true }),
    });
    expect(await waitlistStore.offerFor("lead-local")).toEqual({
      kind: "member",
      percent: 50,
    });
    expect((await waitlistStore.summary()).pending).toBe(1);
  });

  it("treats simultaneous case-variant inserts as one membership after a unique conflict", async () => {
    const waitlistStore = new MemoryWaitlistStore();
    const provision = vi.fn(async () => ({ account: true }));
    let initialReads = 0;
    let releaseReads!: () => void;
    const bothRead = new Promise<void>((resolve) => {
      releaseReads = resolve;
    });
    let savedLead: Lead | null = null;
    const leadStore = {
      findLeadByEmail: async () => {
        if (++initialReads <= 2) {
          if (initialReads === 2) releaseReads();
          await bothRead;
          return null;
        }
        return savedLead
          ? {
              id: "one-lead",
              mobile: savedLead.mobile,
              declaredMonthlyPay: savedLead.declaredMonthlyPay ?? null,
            }
          : null;
      },
      save: async (lead: Lead) => {
        if (savedLead) return { ok: false, duplicateWaitlistEmail: true };
        savedLead = lead;
        return { ok: true, id: "one-lead" };
      },
    } as unknown as LeadStore;
    const first = parseWaitlistRequest(raw);
    const second = parseWaitlistRequest({ ...raw, email: "sam@example.com" });
    if (!first || !second) throw new Error("Expected valid waitlist requests");
    const results = await Promise.all([
      enrollWaitlist(first, { leadStore, waitlistStore, provision }),
      enrollWaitlist(second, { leadStore, waitlistStore, provision }),
    ]);
    expect(results).toEqual([
      { newMembership: true, leadId: "one-lead" },
      { newMembership: false, leadId: "one-lead" },
    ]);
    expect(provision).toHaveBeenCalledTimes(1);
    expect((await waitlistStore.summary()).pending).toBe(1);
  });

  it("uses stored contact on repeat and never replaces it with submitted values", async () => {
    const save = vi.fn();
    const provision = vi.fn();
    const ensureAccount = vi.fn(async () => undefined);
    const leadStore = {
      findLeadByEmail: async () => ({
        id: "stored-id",
        mobile: "07412 000000",
        declaredMonthlyPay: 2000,
      }),
      nameFor: async () => "Stored Name",
      emailFor: async () => "stored@example.com",
      save,
    } as unknown as LeadStore;
    const waitlistStore = {
      enrollExisting: vi.fn(async () => true),
    } as unknown as WaitlistStore;
    const input = parseWaitlistRequest({ ...raw, email: "stored@example.com" });
    if (!input) throw new Error("invalid fixture");
    const result = await enrollWaitlist(input, {
      leadStore,
      waitlistStore,
      provision,
      ensureAccount,
    });

    expect(result).toEqual({ newMembership: true, leadId: "stored-id" });
    expect(save).not.toHaveBeenCalled();
    expect(provision).not.toHaveBeenCalled();
    expect(ensureAccount).toHaveBeenCalledWith(
      "stored@example.com",
      "Stored Name",
    );
  });

  it("acknowledges a saved lead when private provisioning fails", async () => {
    const leadStore = {
      findLeadByEmail: async () => null,
      save: async () => ({ ok: true, id: "lead-2" }),
    } as unknown as LeadStore;
    const input = parseWaitlistRequest(raw);
    if (!input) throw new Error("invalid fixture");
    expect(
      await enrollWaitlist(input, {
        leadStore,
        waitlistStore: {} as WaitlistStore,
        provision: async () => {
          throw new Error("auth down");
        },
      }),
    ).toEqual({ newMembership: true, leadId: "lead-2" });
  });
});
