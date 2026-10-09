/**
 * Admin overview funnel from recorded evidence: lead capture, document arrival,
 * declaration, and successful payment. Each count is independent, so a stage may
 * exceed the one before it. A lead's manually assigned status is not consulted.
 */

export type FunnelStageKey = "leads" | "docs" | "declaration" | "paid";

export interface FunnelCounts {
  leads: number | null;
  docs: number | null;
  declaration: number | null;
  paid: number | null;
}

export interface FunnelStage {
  key: FunnelStageKey;
  label: string;
  count: number | null;
  conversion: number | null;
  widthPct: number;
}

const STAGES: { key: FunnelStageKey; label: string }[] = [
  { key: "leads", label: "Leads" },
  { key: "docs", label: "Docs uploaded" },
  { key: "declaration", label: "Declaration" },
  { key: "paid", label: "Paid" },
];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function buildFunnel(counts: FunnelCounts): FunnelStage[] {
  const known = STAGES.map((stage) => counts[stage.key]).filter(
    (count): count is number => count !== null,
  );
  const max = known.length ? Math.max(...known) : 0;

  return STAGES.map((stage, index) => {
    const count = counts[stage.key];
    const previous = index === 0 ? null : counts[STAGES[index - 1].key];
    return {
      ...stage,
      count,
      conversion:
        count === null || previous === null || previous === 0
          ? null
          : round1((count / previous) * 100),
      widthPct: count === null || max <= 0 ? 0 : round1((count / max) * 100),
    };
  });
}
