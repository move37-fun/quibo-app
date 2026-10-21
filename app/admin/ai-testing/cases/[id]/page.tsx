import { FlaskConical } from "lucide-react";
import { Workbench } from "@/components/admin/ai-testing/Workbench";
import { PageHeader } from "@/components/admin/PageHeader";

export const dynamic = "force-dynamic";

/** Case details retain the admin layout and the guarded AI-testing API. */
export default async function AiTestCasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ run?: string | string[] }>;
}) {
  const { id } = await params;
  const { run } = await searchParams;
  const runId = typeof run === "string" ? run : undefined;
  return (
    <div className="space-y-5">
      <PageHeader
        title="AI testing"
        icon={FlaskConical}
        description="Run private document tests, inspect saved evidence, and review prompt changes."
      />
      <Workbench key={`${id}:${runId ?? ""}`} caseId={id} runId={runId} />
    </div>
  );
}
