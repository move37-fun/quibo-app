"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { LaunchReadiness } from "@/lib/waitlist/launch";
import type { WaitlistReviewCase, WaitlistSummary } from "@/lib/waitlist/store";

const reasonLabels: Record<string, string> = {
  customer_routes_closed: "Open the customer and token routes.",
  waitlist_home_still_enabled:
    "Switch the production homepage back to the product.",
  launch_price_unset: "Set a positive launch price.",
  base_url_unavailable: "Set the public HTTPS base URL.",
  launch_template_unset: "Set the launch WhatsApp template SID.",
  launch_template_not_approved_utility:
    "Approve the launch WhatsApp Utility template with name and link variables.",
};

export function WaitlistLaunch({
  summary,
  readiness,
  reviewCases,
  metaConfigured,
  asOf,
}: {
  summary: WaitlistSummary;
  readiness: LaunchReadiness;
  reviewCases: WaitlistReviewCase[];
  metaConfigured: boolean;
  asOf: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [sid, setSid] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});

  async function sendBatch() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/waitlist/send", {
        method: "POST",
      });
      const result = await response.json();
      setMessage(
        response.ok
          ? `Batch finished: ${result.sent} sent, ${result.held} require review.`
          : `Batch could not run: ${result.error}.`,
      );
      router.refresh();
    } catch {
      setMessage(
        "Could not reach the server. Check the queue before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function review(leadId: string, action: "confirm_sent" | "retry") {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/waitlist/review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          leadId,
          action,
          ...(action === "confirm_sent"
            ? { sid: sid[leadId]?.trim() }
            : { confirmedNotSent: confirmed[leadId] === true }),
        }),
      });
      const result = await response.json();
      setMessage(
        response.ok ? "Review saved." : `Review failed: ${result.error}.`,
      );
      router.refresh();
    } catch {
      setMessage(
        "Could not reach the server. Check the invitation status before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-4">
        {(["pending", "sending", "sent", "held"] as const).map((status) => (
          <div key={status} className="rounded-lg border bg-card p-4">
            <p className="text-sm capitalize text-muted-foreground">{status}</p>
            <p className="text-2xl font-semibold tabular-nums">
              {summary[status]}
            </p>
          </div>
        ))}
      </div>

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <h2 className="font-semibold">Launch invitations</h2>
        {readiness.ready ? (
          <p className="text-sm">
            Launch settings are ready. Each click sends at most 20 pending
            invitations.
          </p>
        ) : (
          <div className="text-sm">
            <p>Invitations are paused until:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {readiness.reasons.map((reason) => (
                <li key={reason}>{reasonLabels[reason] ?? reason}</li>
              ))}
            </ul>
          </div>
        )}
        {!metaConfigured && (
          <p className="text-sm text-amber-700 dark:text-amber-300">
            Meta conversion measurement is not fully configured. This does not
            block invitations.
          </p>
        )}
        <Button
          type="button"
          disabled={!readiness.ready || busy || summary.pending === 0}
          onClick={sendBatch}
        >
          Send next batch (up to 20)
        </Button>
      </section>

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <h2 className="font-semibold">Needs manual review</h2>
        <p className="text-sm text-muted-foreground">
          Check Twilio before retrying an uncertain invitation. A sending case
          can be reviewed after ten minutes.
        </p>
        {reviewCases.length === 0 ? (
          <p className="text-sm">No unresolved invitations.</p>
        ) : (
          <ul className="space-y-4">
            {reviewCases.map((item) => {
              const tooRecent =
                item.status === "sending" &&
                (!item.claimedAt ||
                  asOf - new Date(item.claimedAt).getTime() < 10 * 60 * 1000);
              return (
                <li key={item.id} className="space-y-2 border-t pt-4 text-sm">
                  <p>
                    <Link
                      className="font-medium underline"
                      href={`/admin/leads/${item.id}`}
                    >
                      {item.name || "Lead"}
                    </Link>{" "}
                    · {item.status}{" "}
                    {item.holdReason ? `· ${item.holdReason}` : ""}
                  </p>
                  {tooRecent ? (
                    <p>Wait for the current send to finish before reviewing.</p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="grid gap-1">
                          Twilio message SID
                          <input
                            className="rounded-md border bg-background px-2 py-1"
                            value={sid[item.id] ?? ""}
                            onChange={(event) =>
                              setSid((old) => ({
                                ...old,
                                [item.id]: event.target.value,
                              }))
                            }
                            placeholder="SM…"
                          />
                        </label>
                        <Button
                          variant="outline"
                          type="button"
                          disabled={
                            busy ||
                            !/^SM[a-fA-F0-9]{32}$/.test(sid[item.id] ?? "")
                          }
                          onClick={() => review(item.id, "confirm_sent")}
                        >
                          Mark sent
                        </Button>
                      </div>
                      <label
                        htmlFor={`retry-confirm-${item.id}`}
                        className="flex items-center gap-2"
                      >
                        <Checkbox
                          id={`retry-confirm-${item.id}`}
                          checked={confirmed[item.id] ?? false}
                          onCheckedChange={(checked) =>
                            setConfirmed((old) => ({
                              ...old,
                              [item.id]: checked === true,
                            }))
                          }
                        />
                        I checked Twilio and confirmed no message was sent.
                      </label>
                      <Button
                        variant="outline"
                        type="button"
                        disabled={busy || !confirmed[item.id]}
                        onClick={() => review(item.id, "retry")}
                      >
                        Return to pending
                      </Button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </div>
  );
}
