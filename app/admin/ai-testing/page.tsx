import { FlaskConical } from "lucide-react";
import { Workbench } from "@/components/admin/ai-testing/Workbench";
import { PageHeader } from "@/components/admin/PageHeader";

export const dynamic = "force-dynamic";

export default function AiTestingPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        title="AI testing"
        icon={FlaskConical}
        description="Run private document tests, inspect saved evidence, and review prompt changes."
      />
      <Workbench />
    </div>
  );
}
