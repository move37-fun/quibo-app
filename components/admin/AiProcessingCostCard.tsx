"use client";

import { ChevronDown, ExternalLink, ReceiptText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { TableBody, TableCell } from "@/components/ui/table";
import { formatAiCost } from "@/lib/ai-costs/format";
import { parseLeadAiCosts } from "@/lib/ai-costs/response";
import type { AiCostRequestView, LeadAiCosts } from "@/lib/ai-costs/types";
import { AdminTable, AdminTableRow } from "./AdminTable";
import { AdminTableHead, AdminTableHeader } from "./AdminTableHeader";
import { SectionTitle } from "./SectionTitle";

const date = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const stages = {
  bank_parse: "Bank statement",
  card_parse: "Credit card statement",
  cis_parse: "CIS statement",
  merchant_category: "Categorisation",
};
type Props = { leadId: string; initialData: LeadAiCosts };

/** A keyed instance prevents state and in-flight request results from crossing lead boundaries. */
export function AiProcessingCostCard(props: Props) {
  return <CostCard key={props.leadId} {...props} />;
}

function CostCard({ leadId, initialData }: Props) {
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setData(initialData);
    setLoading(false);
    setError(false);
    return () => {
      pending.current?.abort();
    };
  }, [initialData]);

  const loadMore = async () => {
    if (loading || data.status !== "available" || !data.nextCursor) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError(false);
    const query = new URLSearchParams({
      before: data.nextCursor.startedAt,
      beforeId: data.nextCursor.id,
    });
    try {
      const response = await fetch(
        `/api/admin/leads/${leadId}/ai-costs?${query}`,
        { signal: controller.signal, cache: "no-store" },
      );
      if (!response.ok) throw new Error("Unavailable");
      const next = parseLeadAiCosts(await response.json());
      if (next?.status !== "available") throw new Error("Unavailable");
      if (controller.signal.aborted || pending.current !== controller) return;
      const seen = new Set(data.requests.map((row) => row.id));
      setData({
        ...next,
        requests: [
          ...data.requests,
          ...next.requests.filter((row) => !seen.has(row.id)),
        ],
      });
    } catch {
      if (!controller.signal.aborted && pending.current === controller)
        setError(true);
    } finally {
      if (!controller.signal.aborted && pending.current === controller)
        setLoading(false);
    }
  };
  const available = data.status === "available" ? data : null;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle icon={ReceiptText}>Recorded AI cost (USD)</SectionTitle>
          <div className="flex items-center gap-2">
            <Badge variant="outline">Estimated</Badge>
            {available && available.summary.excludedRequestCount > 0 && (
              <Badge variant="warning">Partial</Badge>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!available ? (
          <p role="status" className="text-sm text-muted-foreground">
            AI cost information unavailable
          </p>
        ) : available.summary.requestCount === 0 ? (
          <p className="text-sm text-muted-foreground">No AI costs recorded</p>
        ) : (
          <>
            <p className="text-2xl font-semibold tabular-nums">
              {available.summary.pricedRequestCount > 0
                ? formatAiCost(available.summary.totalNanoUsd)
                : "Unknown"}
            </p>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Document parsing</dt>
                <dd className="font-medium tabular-nums">
                  {available.summary.pricedRequestCount > 0
                    ? formatAiCost(available.summary.parsingNanoUsd)
                    : "–"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Categorisation</dt>
                <dd className="font-medium tabular-nums">
                  {available.summary.pricedRequestCount > 0
                    ? formatAiCost(available.summary.categorizationNanoUsd)
                    : "–"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Requests</dt>
                <dd className="font-medium">
                  {available.summary.requestCount}
                </dd>
              </div>
            </dl>
            {available.summary.lastRequestedAt && (
              <p className="text-xs text-muted-foreground">
                Latest request:{" "}
                <time dateTime={available.summary.lastRequestedAt}>
                  {date.format(new Date(available.summary.lastRequestedAt))}
                </time>
              </p>
            )}
            {available.summary.excludedRequestCount > 0 && (
              <p className="text-sm text-muted-foreground">
                {available.summary.excludedRequestCount}{" "}
                {available.summary.excludedRequestCount === 1
                  ? "request has"
                  : "requests have"}{" "}
                unknown usage or pricing and{" "}
                {available.summary.excludedRequestCount === 1 ? "is" : "are"}{" "}
                excluded from the estimate.
              </p>
            )}
            <Collapsible>
              <CollapsibleTrigger
                render={<Button variant="outline" size="sm" />}
              >
                Request details
                <ChevronDown className="size-4" />
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-3 pt-3">
                <RequestTable rows={available.requests} />
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    Could not load more requests. Try again.
                  </p>
                )}
                {available.nextCursor && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={loadMore}
                    disabled={loading}
                  >
                    {loading ? "Loading…" : error ? "Retry" : "Load more"}
                  </Button>
                )}
              </CollapsibleContent>
            </Collapsible>
          </>
        )}
        <p className="text-xs text-muted-foreground">
          Processing before cost tracking began is excluded. Estimates use
          published API prices and may differ from Anthropic&apos;s bill.
        </p>
        <div className="space-y-1">
          <a
            href="https://platform.claude.com/cost"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline focus-visible:underline"
          >
            Open Anthropic cost dashboard
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
          <p className="text-xs text-muted-foreground">
            Shows workspace spending. This lead&apos;s recorded breakdown is
            shown here.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

/** Static newest-first headers: pagination and totals are authoritative on the server. */
function RequestTable({ rows }: { rows: AiCostRequestView[] }) {
  return (
    <div className="max-w-full overflow-x-auto">
      <AdminTable
        columns={[
          "time",
          "stage",
          "model",
          "outcome",
          "tokens",
          "cost",
          "request",
        ]}
      >
        <AdminTableHeader>
          <AdminTableRow>
            {[
              "Time",
              "Stage",
              "Model",
              "Outcome",
              "Tokens",
              "Cost (USD)",
              "Request ID",
            ].map((title) => (
              <AdminTableHead key={title}>{title}</AdminTableHead>
            ))}
          </AdminTableRow>
        </AdminTableHeader>
        <TableBody>
          {rows.map((row) => (
            <AdminTableRow key={row.id}>
              <TableCell className="text-xs">
                {date.format(new Date(row.startedAt))}
              </TableCell>
              <TableCell>
                {stages[row.stage]}
                {row.testRunId && (
                  <Badge variant="outline" className="ml-1">
                    Test run
                  </Badge>
                )}
              </TableCell>
              <TableCell className="font-mono text-xs">{row.model}</TableCell>
              <TableCell>
                {row.state === "pending"
                  ? "Usage pending"
                  : row.state === "failed"
                    ? "Failed"
                    : row.stopReason === "refusal"
                      ? "Refused"
                      : row.stopReason === "max_tokens"
                        ? "Truncated"
                        : "Completed"}
              </TableCell>
              <TableCell className="text-xs">
                {row.usage ? (
                  <span>
                    Input {row.usage.inputTokens.toLocaleString("en-GB")} ·
                    Output {row.usage.outputTokens.toLocaleString("en-GB")}
                    <br />
                    Cache read{" "}
                    {row.usage.cacheReadTokens.toLocaleString("en-GB")} · Write
                    5m {row.usage.cacheWrite5mTokens.toLocaleString("en-GB")} ·
                    Write 1h{" "}
                    {row.usage.cacheWrite1hTokens.toLocaleString("en-GB")}
                  </span>
                ) : (
                  "Unknown"
                )}
              </TableCell>
              <TableCell className="tabular-nums">
                {row.costNanoUsd === null
                  ? "Unknown"
                  : formatAiCost(row.costNanoUsd, true)}
              </TableCell>
              <TableCell className="font-mono text-xs">
                {row.providerRequestId ?? "–"}
              </TableCell>
            </AdminTableRow>
          ))}
        </TableBody>
      </AdminTable>
    </div>
  );
}
