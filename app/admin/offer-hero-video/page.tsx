import { PlayCircle } from "lucide-react";
import { OfferHeroVideoForm } from "@/components/admin/OfferHeroVideoForm";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { requireAdmin } from "@/lib/admin/session";
import { loadOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";
import type { MarketingOffer } from "@/lib/marketing/offer-video";

export const dynamic = "force-dynamic";

export default async function OfferHeroVideoPage() {
  await requireAdmin();
  const offers: { offer: MarketingOffer; title: string }[] = [
    { offer: "upfront_49", title: "£49 upfront" },
    { offer: "when_ready_99", title: "£99 when ready" },
    { offer: "guided_149", title: "£149 guided" },
  ];
  const settings = await Promise.all(
    offers.map(({ offer }) => loadOfferHeroVideo(offer)),
  );
  return (
    <div className="space-y-6">
      <PageHeader
        icon={PlayCircle}
        title="Offer hero video"
        description="Set a separate video for each offer. Changes appear without a deployment."
      />
      {offers.map(({ offer, title }, index) => (
        <Card key={offer}>
          <CardContent className="space-y-4 pt-6">
            <h2 className="text-xl font-semibold">{title}</h2>
            <OfferHeroVideoForm
              offer={offer}
              initialUrl={settings[index].url}
              available={settings[index].available}
            />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
