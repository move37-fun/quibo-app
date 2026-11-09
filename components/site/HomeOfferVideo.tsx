import { OfferHeroMedia } from "@/components/site/OfferHeroMedia";
import { loadOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";
import { offerVideoSource } from "@/lib/marketing/offer-video";

/** The classic calculator has the £99 pay-when-ready service. */
export async function HomeOfferVideo() {
  const { url } = await loadOfferHeroVideo("when_ready_99");
  return (
    <section
      aria-labelledby="home-offer-video-title"
      className="mx-auto w-full max-w-3xl px-5 py-14 sm:py-20"
    >
      <div className="text-center">
        <h2
          id="home-offer-video-title"
          className="text-3xl font-bold tracking-tight sm:text-4xl"
        >
          See how Quibo works
        </h2>
        <p className="text-muted-foreground mx-auto mt-4 max-w-2xl text-lg">
          Watch how the £99 service takes you from your statements to an online
          filing guide.
        </p>
      </div>
      <div className="mt-8">
        <OfferHeroMedia
          source={offerVideoSource("when_ready_99", url)}
          label="Watch the £99 Quibo explainer"
        />
      </div>
    </section>
  );
}
