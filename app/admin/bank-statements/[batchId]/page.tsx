/**
 * One bank-statement batch, line by line, with what categorisation concluded.
 *
 * THE SCREEN THAT REPLACES THE BLACK BOX. Before it, running Categorise produced
 * "12 merchants — 8 proposed, 1 personal, 0 unplaceable, 3 never allowable" in transient
 * component state on the lead page: thrown away on navigation, naming no merchant, and
 * printing four internal words raw. There was no page anywhere in the app showing what a
 * statement had actually been parsed as.
 *
 * Gated by the admin layout (`ADMIN_DASHBOARD_ENABLED` + `requireAdmin`), like every
 * other /admin route — no second check here.
 */

import { ListChecks } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BatchReviewClient } from "@/components/admin/BatchReviewClient";
import { PageHeader } from "@/components/admin/PageHeader";
import { CategorizeReviewTable } from "@/components/categorize-review/CategorizeReviewTable";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { nextActionsFor } from "@/lib/categorize-review/labels";
import { loadBatchReview } from "@/lib/categorize-review/load";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Integer pence → "£1,234.56". */
const money = (pence: number) =>
  `£${(pence / 100).toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default async function BatchReviewPage({
  params,
}: {
  params: Promise<{ batchId: string }>;
}) {
  const { batchId } = await params;

  const [batch, result] = await Promise.all([
    getBankStatementStore().getBatch(batchId),
    loadBatchReview(batchId),
  ]);
  if (!batch) notFound();

  const leadHref = batch.leadId ? `/admin/leads/${batch.leadId}` : null;

  if (result.kind !== "ready") {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader
          title="Statement review"
          icon={ListChecks}
          description={
            leadHref ? <Link href={leadHref}>Back to the lead</Link> : undefined
          }
        />
        <Card>
          <CardHeader>
            <CardTitle>
              {result.kind === "unavailable"
                ? "We can't read this batch right now"
                : "Not ready to review yet"}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-muted-foreground text-sm">
            {/* A read failure and a not-ready batch are different problems with
                different fixes, so they never share a message. An empty table would
                be worse than either: it would say the statement has no transactions. */}
            <p>
              {result.kind === "unavailable"
                ? "Something went wrong on our side. Refresh in a moment: nothing has been lost."
                : result.reason}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { review } = result;
  const modelIds = review.groups.flatMap((group) =>
    group.modelProposalId ? [group.modelProposalId] : [],
  );
  const confirmed =
    modelIds.length > 0
      ? await getServiceSupabase()
          ?.from("ai_review_labels")
          .select("source_row_id")
          .eq("source_kind", "merchant_category")
          .eq("error_type", "confirmed")
          .in("source_row_id", modelIds)
      : { data: [], error: null };
  const confirmedModelIds =
    confirmed && !confirmed.error
      ? (confirmed.data ?? []).map((row) => row.source_row_id as string)
      : null;
  const notCategorized = review.groups.filter(
    (g) => g.status.kind === "not_categorised",
  ).length;
  const unplaceable = review.groups.filter(
    (g) => g.status.kind === "unplaceable",
  ).length;
  const actions = nextActionsFor({
    notCategorizedCount: notCategorized,
    unplaceableCount: unplaceable,
    attempted: review.attempted,
  });

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={batch.leadId ? "Statement review" : "Statement review (no lead)"}
        icon={ListChecks}
        description={
          leadHref ? <Link href={leadHref}>Back to the lead</Link> : undefined
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Money out" value={money(review.totalOutPence)} />
        <Stat label="Merchants" value={String(review.groups.length)} />
        <Stat
          label="Proposed as claimable"
          value={money(review.proposedTotalPence)}
          // The single most misreadable number on the page, so it says what it is
          // right underneath. Nothing here is a claim: only the customer's answer
          // mints one, and this is the ceiling if they accept everything unchanged.
          note="Provisional: not a claim. The subbie still has to confirm each one."
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>What to do next</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="flex list-decimal flex-col gap-1.5 pl-4 text-sm">
            {actions.map((action) => (
              <li key={action}>{action}</li>
            ))}
          </ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Every transaction</CardTitle>
        </CardHeader>
        <CardContent>
          {/*
            READ-ONLY when the taxonomy is unsigned. Correcting a category means
            proposing against categories nobody has signed off, which is exactly why
            the categorise route 404s in that state — and the override route does too,
            so offering the control here would produce a dropdown that always fails.
            The table takes no `onOverride` in that case and renders without it.
          */}
          {EXPENSE_TAXONOMY_SIGNED_OFF ? (
            <BatchReviewClient
              batchId={batchId}
              review={review}
              confirmedModelIds={confirmedModelIds}
              // The same list `loadBatchReview` aligned its statuses with, so a
              // line's `sourceFileIndex` and this array agree by construction.
              filePaths={batch.files.map((file) => file.path ?? null)}
            />
          ) : (
            <CategorizeReviewTable review={review} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="font-semibold text-lg tabular-nums">{value}</p>
      {note ? (
        <p className="mt-1 text-muted-foreground text-xs">{note}</p>
      ) : null}
    </div>
  );
}
