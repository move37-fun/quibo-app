"use client";

import { Play } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { parseOfferHeroVideo } from "@/lib/marketing/offer-hero-video";

/** Wait for a click before loading the third-party player. */
export function OfferHeroMedia({ url }: { url?: string | null }) {
  const [playing, setPlaying] = useState(false);
  const video = parseOfferHeroVideo(url);

  if (playing && video)
    return (
      <div className="aspect-video overflow-hidden rounded-2xl border border-border bg-foreground">
        <iframe
          className="h-full w-full"
          title="See how Quibo gets your return ready"
          src={video.embedUrl}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin"
        />
      </div>
    );

  const poster = (
    <>
      <Image
        alt=""
        className="object-cover opacity-30"
        fill
        priority
        sizes="(max-width: 1024px) 100vw, 50vw"
        src="/carpenter-at-work.jpg"
      />
      <div className="relative max-w-sm">
        <span className="inline-flex items-center gap-2 rounded-full border border-background/40 px-3 py-1 text-xs font-bold uppercase tracking-widest">
          {video ? <Play aria-hidden className="size-3 fill-current" /> : null}
          {video ? "Watch video" : "Video coming soon"}
        </span>
        <p className="mt-4 text-2xl font-bold leading-tight">
          See how Quibo gets your return ready.
        </p>
      </div>
    </>
  );

  return (
    <>
      {video ? (
        <button
          type="button"
          aria-label="Play the Quibo offer video"
          onClick={() => setPlaying(true)}
          className="relative flex aspect-video w-full items-end overflow-hidden rounded-2xl border border-border bg-foreground p-6 text-left text-background sm:p-8"
        >
          {poster}
        </button>
      ) : (
        <div className="relative flex aspect-video items-end overflow-hidden rounded-2xl border border-border bg-foreground p-6 text-background sm:p-8">
          {poster}
        </div>
      )}
      {!video ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Video placeholder: illustrative stock photograph by Ron Lach via
          Pexels, not a Quibo customer.
        </p>
      ) : null}
    </>
  );
}
