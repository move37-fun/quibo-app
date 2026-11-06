import { PlayCircle } from "lucide-react";
import { OfferHeroVideoForm } from "@/components/admin/OfferHeroVideoForm";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { requireAdmin } from "@/lib/admin/session";
import { loadOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";

export const dynamic = "force-dynamic";

export default async function OfferHeroVideoPage() {
  await requireAdmin();
  const { url, available } = await loadOfferHeroVideo();
  return (
    <div className="space-y-6">
      <PageHeader
        icon={PlayCircle}
        title="Offer hero video"
        description="Set the video shown on the £49 and £149 offer pages. Changes appear without a deployment."
      />
      <Card>
        <CardContent className="pt-6">
          <OfferHeroVideoForm initialUrl={url} available={available} />
        </CardContent>
      </Card>
    </div>
  );
}
