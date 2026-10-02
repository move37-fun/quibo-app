import { ScanText } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/admin/PageHeader";
import { ParseFieldReview } from "@/components/admin/ParseFieldReview";
import { ParseReviewLookup } from "@/components/admin/ParseReviewLookup";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { reviewableFields } from "@/lib/ai/review-labels";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ParseRow {
  id: string;
  lead_id: string | null;
  source_type?: string;
  outcome: string;
  model: string;
  parsed_at: string;
  parsed?: unknown;
}

export default async function AiReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; id?: string }>;
}) {
  const { kind, id } = await searchParams;
  const svc = getServiceSupabase();
  if (!svc) return <p>Review data is unavailable.</p>;

  const [bank, cis] = await Promise.all([
    svc
      .from("parsed_statements")
      .select("id, lead_id, source_type, outcome, model, parsed_at")
      .order("parsed_at", { ascending: false })
      .limit(25),
    svc
      .from("parsed_cis_statements")
      .select("id, lead_id, outcome, model, parsed_at")
      .order("parsed_at", { ascending: false })
      .limit(25),
  ]);
  if (bank.error || cis.error)
    return <p>Could not load the review queue. Try again.</p>;

  const recent = [
    ...((bank.data ?? []) as ParseRow[]).map((row) => ({
      ...row,
      kind: row.source_type === "credit_card" ? "card_parse" : "bank_parse",
    })),
    ...((cis.data ?? []) as ParseRow[]).map((row) => ({
      ...row,
      kind: "cis_parse",
    })),
  ]
    .sort((a, b) => b.parsed_at.localeCompare(a.parsed_at))
    .slice(0, 50);

  let selected: (ParseRow & { kind: string }) | null = null;
  if (
    id &&
    UUID.test(id) &&
    ["bank_parse", "card_parse", "cis_parse"].includes(kind ?? "")
  ) {
    const cisKind = kind === "cis_parse";
    const { data } = cisKind
      ? await svc
          .from("parsed_cis_statements")
          .select("id, lead_id, outcome, model, parsed_at, parsed")
          .eq("id", id)
          .maybeSingle()
      : await svc
          .from("parsed_statements")
          .select("id, lead_id, source_type, outcome, model, parsed_at, parsed")
          .eq("id", id)
          .maybeSingle();
    if (
      data &&
      (cisKind ||
        (data as ParseRow).source_type ===
          (kind === "card_parse" ? "credit_card" : "bank"))
    )
      selected = { ...(data as ParseRow), kind: kind ?? "" };
  }
  const labels = selected
    ? await svc
        .from("ai_review_labels")
        .select(
          "field_path, correct_value, error_type, reviewed_at, reviewed_by",
        )
        .eq("source_kind", selected.kind)
        .eq("source_row_id", selected.id)
        .order("reviewed_at", { ascending: false })
    : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="AI document review"
        icon={ScanText}
        description="Check extracted fields against source documents and record verified corrections."
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          render={<a href="/api/admin/ai-review/export?kind=fields" />}
        >
          Export reviewed fields
        </Button>
        <Button
          variant="outline"
          render={<a href="/api/admin/ai-review/export?kind=merchants" />}
        >
          Export merchant corrections
        </Button>
      </div>
      <Card>
        <CardContent className="space-y-3">
          <h2 className="font-semibold">Recent parse results</h2>
          <p className="text-sm text-muted-foreground">
            Select a result, then open its source document from the relevant
            case before marking a field as verified. Reviews are evidence only
            and do not alter a return.
          </p>
          <ParseReviewLookup />
          <div className="grid gap-2 sm:grid-cols-2">
            {recent.map((row) => (
              <Link
                key={`${row.kind}:${row.id}`}
                href={`/admin/ai-review?kind=${row.kind}&id=${row.id}`}
                className="rounded-lg border p-3 text-sm hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="block font-medium">
                  {row.kind === "cis_parse"
                    ? "CIS"
                    : row.kind === "card_parse"
                      ? "Credit card"
                      : "Bank"}{" "}
                  · {row.outcome}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {new Date(row.parsed_at).toLocaleString("en-GB")} ·{" "}
                  {row.model}
                </span>
                <span className="block text-xs text-muted-foreground">
                  Case {row.lead_id?.slice(0, 8) ?? "unknown"} · Result{" "}
                  {row.id.slice(0, 8)}
                </span>
              </Link>
            ))}
          </div>
        </CardContent>
      </Card>
      {selected?.lead_id ? (
        <Link
          href={`/admin/leads/${selected.lead_id}`}
          className="text-sm underline underline-offset-4"
        >
          Open this case and its source documents
        </Link>
      ) : null}
      {selected && labels?.error ? (
        <p role="alert" className="text-sm text-destructive">
          Could not read existing review labels. Refresh before recording a new
          one.
        </p>
      ) : null}
      {selected && !labels?.error ? (
        <ParseFieldReview
          sourceKind={
            selected.kind as "bank_parse" | "card_parse" | "cis_parse"
          }
          sourceRowId={selected.id}
          fields={reviewableFields(selected.parsed)}
          labels={labels?.data ?? []}
        />
      ) : null}
    </div>
  );
}
