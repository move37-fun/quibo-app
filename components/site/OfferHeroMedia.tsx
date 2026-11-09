"use client";

import { Play } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { parseOfferHeroVideo } from "@/lib/marketing/offer-hero-video";
import type { OfferVideoSource } from "@/lib/marketing/offer-video";

/** Wait for a click before loading the third-party player. */
export function OfferHeroMedia({
  url,
  source,
  label = "Play the Quibo offer video",
}: {
  url?: string | null;
  source?: OfferVideoSource;
  label?: string;
}) {
  const [playing, setPlaying] = useState(false);
  const parsed = source ? null : parseOfferHeroVideo(url);
  const video: OfferVideoSource | null =
    source ??
    (parsed
      ? { kind: "external", url: parsed.url, embedUrl: parsed.embedUrl }
      : null);

  if (video?.kind === "local") {
    if (!playing)
      return (
        <button
          aria-label={label}
          className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-2xl border border-border bg-foreground"
          onClick={() => setPlaying(true)}
          type="button"
        >
          <Image
            alt=""
            className="object-cover"
            fill
            sizes="(max-width: 768px) 100vw, 1120px"
            src={video.poster}
          />
          <span className="relative flex size-14 items-center justify-center rounded-full bg-foreground/85 text-background shadow-lg sm:size-16">
            <Play aria-hidden className="ml-1 size-6 fill-current" />
          </span>
        </button>
      );
    return (
      <video
        aria-label={label}
        autoPlay
        className="aspect-video w-full rounded-2xl border border-border bg-foreground object-cover"
        controls
        playsInline
        poster={video.poster}
        preload="none"
        src={video.src}
      >
        <track
          kind="captions"
          label="English"
          src={video.src.replace(/\.mp4$/, ".vtt")}
          srcLang="en"
        />
        Your browser cannot play this video.
      </video>
    );
  }

  if (playing && video?.kind === "external")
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
          aria-label={label}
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
    </>
  );
}
