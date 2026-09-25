import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";

export type WaitlistOffer =
  | { kind: "none" }
  | { kind: "member"; percent: 50 }
  | { kind: "error" };

export interface WaitlistCandidate {
  id: string;
  name: string;
  mobile: string;
  email: string;
  declaredMonthlyPay: number | null;
  noticeVersion: string;
}

export interface WaitlistClaim extends WaitlistCandidate {
  claimedAt: string;
}

export interface WaitlistSummary {
  pending: number;
  sending: number;
  sent: number;
  held: number;
}

export interface WaitlistReviewCase {
  id: string;
  name: string;
  status: "sending" | "held";
  holdReason: string | null;
  claimedAt: string | null;
}

export interface WaitlistStore {
  /** Local stub hooks: Supabase persists these fields through LeadStore itself. */
  registerNew?(row: WaitlistCandidate): void;
  registerExisting?(row: Omit<WaitlistCandidate, "noticeVersion">): void;
  enrollExisting(leadId: string, noticeVersion: string): Promise<boolean>;
  offerFor(leadId: string): Promise<WaitlistOffer>;
  claimBatch(limit: number): Promise<WaitlistClaim[]>;
  markSent(leadId: string, sid: string, claimedAt: string): Promise<boolean>;
  markHeld(leadId: string, reason: string, claimedAt: string): Promise<void>;
  releaseForRetry(
    leadId: string,
    expected: WaitlistReviewCase,
  ): Promise<boolean>;
  confirmSentAfterReview(
    leadId: string,
    sid: string,
    expected: WaitlistReviewCase,
  ): Promise<boolean>;
  summary(): Promise<WaitlistSummary>;
  reviewQueue(limit: number): Promise<WaitlistReviewCase[]>;
  reviewCase(leadId: string): Promise<WaitlistReviewCase | null>;
}

interface MemoryRow extends WaitlistCandidate {
  status: "none" | "pending" | "sending" | "sent" | "held";
  sid?: string;
  holdReason?: string;
  claimedAt?: string;
}

export class MemoryWaitlistStore implements WaitlistStore {
  private rows = new Map<string, MemoryRow>();
  private claimSequence = 0;
  registerNew(row: WaitlistCandidate): void {
    this.rows.set(row.id, { ...row, status: "pending" });
  }
  registerExisting(row: Omit<WaitlistCandidate, "noticeVersion">): void {
    if (!this.rows.has(row.id)) this.seed(row);
  }
  seed(row: Omit<WaitlistCandidate, "noticeVersion">): void {
    this.rows.set(row.id, { ...row, noticeVersion: "", status: "none" });
  }
  async enrollExisting(
    leadId: string,
    noticeVersion: string,
  ): Promise<boolean> {
    const row = this.rows.get(leadId);
    if (row?.status !== "none") return false;
    if (
      [...this.rows.values()].some(
        (other) =>
          other.status !== "none" &&
          other.email.trim().toLowerCase() === row.email.trim().toLowerCase(),
      )
    )
      return false;
    row.status = "pending";
    row.noticeVersion = noticeVersion;
    return true;
  }
  async offerFor(leadId: string): Promise<WaitlistOffer> {
    return this.rows.get(leadId)?.status === "none" || !this.rows.has(leadId)
      ? { kind: "none" }
      : { kind: "member", percent: 50 };
  }
  async claimBatch(limit: number): Promise<WaitlistClaim[]> {
    const claimed = [...this.rows.values()]
      .filter((row) => row.status === "pending")
      .slice(0, Math.max(0, Math.min(20, limit)));
    const result: WaitlistClaim[] = [];
    for (const row of claimed) {
      row.status = "sending";
      const claimedAt = new Date(
        Date.now() + ++this.claimSequence,
      ).toISOString();
      row.claimedAt = claimedAt;
      result.push({
        id: row.id,
        name: row.name,
        mobile: row.mobile,
        email: row.email,
        declaredMonthlyPay: row.declaredMonthlyPay,
        noticeVersion: row.noticeVersion,
        claimedAt,
      });
    }
    return result;
  }
  async markSent(
    leadId: string,
    sid: string,
    claimedAt: string,
  ): Promise<boolean> {
    const row = this.rows.get(leadId);
    if (row?.status !== "sending" || row.claimedAt !== claimedAt) return false;
    row.status = "sent";
    row.sid = sid;
    return true;
  }
  async markHeld(
    leadId: string,
    reason: string,
    claimedAt: string,
  ): Promise<void> {
    const row = this.rows.get(leadId);
    if (row?.status === "sending" && row.claimedAt === claimedAt) {
      row.status = "held";
      row.holdReason = reason;
    }
  }
  async releaseForRetry(
    leadId: string,
    expected: WaitlistReviewCase,
  ): Promise<boolean> {
    const row = this.rows.get(leadId);
    if (
      row?.status !== expected.status ||
      (row.claimedAt ?? null) !== expected.claimedAt
    )
      return false;
    row.status = "pending";
    row.holdReason = undefined;
    row.claimedAt = undefined;
    return true;
  }
  async confirmSentAfterReview(
    leadId: string,
    sid: string,
    expected: WaitlistReviewCase,
  ): Promise<boolean> {
    const row = this.rows.get(leadId);
    if (
      row?.status !== expected.status ||
      (row.claimedAt ?? null) !== expected.claimedAt
    )
      return false;
    row.status = "sent";
    row.sid = sid;
    return true;
  }
  async summary(): Promise<WaitlistSummary> {
    const rows = [...this.rows.values()];
    return {
      pending: rows.filter((row) => row.status === "pending").length,
      sending: rows.filter((row) => row.status === "sending").length,
      sent: rows.filter((row) => row.status === "sent").length,
      held: rows.filter((row) => row.status === "held").length,
    };
  }
  async reviewQueue(limit: number): Promise<WaitlistReviewCase[]> {
    return [...this.rows.values()]
      .filter((row) => row.status === "sending" || row.status === "held")
      .slice(0, Math.max(0, Math.min(limit, 50)))
      .map((row) => ({
        id: row.id,
        name: row.name,
        status: row.status as "sending" | "held",
        holdReason: row.holdReason ?? null,
        claimedAt: row.claimedAt ?? null,
      }));
  }
  async reviewCase(leadId: string): Promise<WaitlistReviewCase | null> {
    return (
      (await this.reviewQueue(50)).find((row) => row.id === leadId) ?? null
    );
  }
}

export class SupabaseWaitlistStore implements WaitlistStore {
  constructor(private readonly client: SupabaseClient) {}
  async enrollExisting(
    leadId: string,
    noticeVersion: string,
  ): Promise<boolean> {
    const { data, error } = await this.client
      .from("leads")
      .update({
        waitlist_joined_at: new Date().toISOString(),
        waitlist_notice_version: noticeVersion,
        waitlist_discount_percent: 50,
        waitlist_invite_status: "pending",
      })
      .eq("id", leadId)
      .is("waitlist_joined_at", null)
      .select("id")
      .maybeSingle();
    if (error) {
      if (error.code === "23505") return false;
      throw new Error("waitlist_enrollment_failed");
    }
    return Boolean(data);
  }
  async offerFor(leadId: string): Promise<WaitlistOffer> {
    const { data, error } = await this.client
      .from("leads")
      .select("waitlist_joined_at,waitlist_discount_percent")
      .eq("id", leadId)
      .maybeSingle();
    if (error) return { kind: "error" };
    if (!data?.waitlist_joined_at) return { kind: "none" };
    return data.waitlist_discount_percent === 50
      ? { kind: "member", percent: 50 }
      : { kind: "error" };
  }
  async claimBatch(limit: number): Promise<WaitlistClaim[]> {
    const { data, error } = await this.client.rpc(
      "claim_waitlist_launch_batch",
      { p_limit: Math.max(1, Math.min(20, Math.floor(limit))) },
    );
    if (error) throw new Error("waitlist_claim_failed");
    return (data ?? []).map((row: Record<string, unknown>) => ({
      id: String(row.id),
      name: String(row.name ?? ""),
      mobile: String(row.mobile ?? ""),
      email: String(row.email ?? ""),
      declaredMonthlyPay:
        row.declared_monthly_pay == null
          ? null
          : Number(row.declared_monthly_pay),
      noticeVersion: String(row.waitlist_notice_version ?? ""),
      claimedAt: String(row.waitlist_claimed_at ?? ""),
    }));
  }
  async markSent(
    leadId: string,
    sid: string,
    claimedAt: string,
  ): Promise<boolean> {
    const { data, error } = await this.client
      .from("leads")
      .update({
        waitlist_invite_status: "sent",
        waitlist_message_sid: sid,
        waitlist_sent_at: new Date().toISOString(),
        waitlist_hold_reason: null,
      })
      .eq("id", leadId)
      .eq("waitlist_invite_status", "sending")
      .eq("waitlist_claimed_at", claimedAt)
      .select("id")
      .maybeSingle();
    if (error) throw new Error("waitlist_mark_sent_failed");
    return Boolean(data);
  }
  async markHeld(
    leadId: string,
    reason: string,
    claimedAt: string,
  ): Promise<void> {
    const { error } = await this.client
      .from("leads")
      .update({
        waitlist_invite_status: "held",
        waitlist_hold_reason: reason.slice(0, 120),
      })
      .eq("id", leadId)
      .eq("waitlist_invite_status", "sending")
      .eq("waitlist_claimed_at", claimedAt);
    if (error) throw new Error("waitlist_mark_held_failed");
  }
  async releaseForRetry(
    leadId: string,
    expected: WaitlistReviewCase,
  ): Promise<boolean> {
    let query = this.client
      .from("leads")
      .update({
        waitlist_invite_status: "pending",
        waitlist_hold_reason: null,
        waitlist_claimed_at: null,
      })
      .eq("id", leadId)
      .eq("waitlist_invite_status", expected.status);
    query = expected.claimedAt
      ? query.eq("waitlist_claimed_at", expected.claimedAt)
      : query.is("waitlist_claimed_at", null);
    const { data, error } = await query.select("id").maybeSingle();
    if (error) throw new Error("waitlist_release_failed");
    return Boolean(data);
  }
  async confirmSentAfterReview(
    leadId: string,
    sid: string,
    expected: WaitlistReviewCase,
  ): Promise<boolean> {
    let query = this.client
      .from("leads")
      .update({
        waitlist_invite_status: "sent",
        waitlist_message_sid: sid,
        waitlist_sent_at: new Date().toISOString(),
        waitlist_hold_reason: null,
      })
      .eq("id", leadId)
      .eq("waitlist_invite_status", expected.status);
    query = expected.claimedAt
      ? query.eq("waitlist_claimed_at", expected.claimedAt)
      : query.is("waitlist_claimed_at", null);
    const { data, error } = await query.select("id").maybeSingle();
    if (error) throw new Error("waitlist_confirm_failed");
    return Boolean(data);
  }
  async summary(): Promise<WaitlistSummary> {
    const states = ["pending", "sending", "sent", "held"] as const;
    const counts = await Promise.all(
      states.map((state) =>
        this.client
          .from("leads")
          .select("id", { count: "exact", head: true })
          .eq("waitlist_invite_status", state),
      ),
    );
    if (counts.some(({ error }) => error))
      throw new Error("waitlist_summary_failed");
    return {
      pending: counts[0].count ?? 0,
      sending: counts[1].count ?? 0,
      sent: counts[2].count ?? 0,
      held: counts[3].count ?? 0,
    };
  }
  async reviewQueue(limit: number): Promise<WaitlistReviewCase[]> {
    const { data, error } = await this.client
      .from("leads")
      .select(
        "id,name,waitlist_invite_status,waitlist_hold_reason,waitlist_claimed_at",
      )
      .in("waitlist_invite_status", ["sending", "held"])
      .order("waitlist_claimed_at", { ascending: true })
      .limit(Math.max(1, Math.min(limit, 50)));
    if (error) throw new Error("waitlist_review_queue_failed");
    return (data ?? []).map((row) => ({
      id: row.id as string,
      name: String(row.name ?? ""),
      status: row.waitlist_invite_status as "sending" | "held",
      holdReason: row.waitlist_hold_reason as string | null,
      claimedAt: row.waitlist_claimed_at as string | null,
    }));
  }
  async reviewCase(leadId: string): Promise<WaitlistReviewCase | null> {
    const { data, error } = await this.client
      .from("leads")
      .select(
        "id,name,waitlist_invite_status,waitlist_hold_reason,waitlist_claimed_at",
      )
      .eq("id", leadId)
      .in("waitlist_invite_status", ["sending", "held"])
      .maybeSingle();
    if (error) throw new Error("waitlist_review_case_failed");
    return data
      ? {
          id: data.id as string,
          name: String(data.name ?? ""),
          status: data.waitlist_invite_status as "sending" | "held",
          holdReason: data.waitlist_hold_reason as string | null,
          claimedAt: data.waitlist_claimed_at as string | null,
        }
      : null;
  }
}

const memoryWaitlistStore = new MemoryWaitlistStore();

export function getWaitlistStore(): WaitlistStore {
  const client = getServiceSupabase();
  return client ? new SupabaseWaitlistStore(client) : memoryWaitlistStore;
}
