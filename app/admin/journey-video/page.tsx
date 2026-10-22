import { PlayCircle } from "lucide-react";
import { JourneyVideoForm } from "@/components/admin/JourneyVideoForm";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { requireAdmin } from "@/lib/admin/session";
import { loadJourneyVideo } from "@/lib/journey/video-store";

export const dynamic = "force-dynamic";

/** Staff can replace the walkthrough without a deployment or uploading media. */
export default async function JourneyVideoPage() {
  await requireAdmin();
  const { url, available } = await loadJourneyVideo();
  return (
    <div className="space-y-6">
      <PageHeader
        icon={PlayCircle}
        title="Journey video"
        description="Update the walkthrough customers watch while their statements are checked."
      />
      <Card>
        <CardContent className="pt-6">
          <JourneyVideoForm initialUrl={url} available={available} />
        </CardContent>
      </Card>
    </div>
  );
}
