import { Send } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { WaitlistLaunch } from "@/components/admin/WaitlistLaunch";
import { readEnv } from "@/lib/env";
import { launchReadiness } from "@/lib/waitlist/launch";
import { getWaitlistStore } from "@/lib/waitlist/store";

export const dynamic = "force-dynamic";

export default async function AdminWaitlistPage() {
  const store = getWaitlistStore();
  const [summary, reviewCases, readiness] = await Promise.all([
    store.summary(),
    store.reviewQueue(50),
    launchReadiness(),
  ]);
  const metaConfigured = Boolean(
    readEnv("META_PIXEL_ID") && readEnv("META_CAPI_ACCESS_TOKEN"),
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Waitlist"
        description="Review members and send launch links when the product is ready."
        icon={Send}
      />
      <WaitlistLaunch
        summary={summary}
        reviewCases={reviewCases}
        readiness={readiness}
        metaConfigured={metaConfigured}
        asOf={Date.now()}
      />
    </div>
  );
}
