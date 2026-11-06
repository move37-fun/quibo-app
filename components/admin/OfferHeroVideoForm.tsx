"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseOfferHeroVideo } from "@/lib/marketing/offer-hero-video";

export function OfferHeroVideoForm({
  initialUrl,
  available,
}: {
  initialUrl: string | null;
  available: boolean;
}) {
  const [url, setUrl] = useState(initialUrl ?? "");
  const [savedUrl, setSavedUrl] = useState(initialUrl);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    error: boolean;
    text: string;
  } | null>(null);
  const video = url.trim() ? parseOfferHeroVideo(url) : null;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || !available || (url.trim() && !video)) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/offer-hero-video", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: video?.url ?? null }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error || "The offer video could not be saved.");
      setSavedUrl(body.url);
      setUrl(body.url ?? "");
      setMessage({
        error: false,
        text: body.url
          ? "Video saved. Both offer pages now show it."
          : "Video removed. Both offer pages now show the image placeholder.",
      });
    } catch (error) {
      setMessage({
        error: true,
        text:
          error instanceof Error
            ? error.message
            : "The offer video could not be saved. Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="max-w-3xl space-y-5">
      <div className="space-y-2">
        <Label htmlFor="offer-hero-video-url">YouTube or Vimeo URL</Label>
        <Input
          id="offer-hero-video-url"
          type="url"
          value={url}
          disabled={saving}
          onChange={(event) => {
            setUrl(event.target.value);
            setMessage(null);
          }}
          aria-describedby="offer-hero-video-help"
          aria-invalid={Boolean(url.trim() && !video)}
          placeholder="https://www.youtube.com/watch?v=..."
        />
        <p id="offer-hero-video-help" className="text-sm text-muted-foreground">
          Paste a publicly viewable video URL. Visitors click the hero image to
          play it. Leave this blank and save to use the image placeholder.
        </p>
        {url.trim() && !video ? (
          <p role="alert" className="text-sm text-destructive">
            Enter a valid YouTube or Vimeo video URL.
          </p>
        ) : null}
      </div>
      {!available ? (
        <p role="alert" className="text-sm text-destructive">
          Video settings are unavailable. Check the database connection and
          apply the offer hero video migration before saving.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          disabled={saving || !available || Boolean(url.trim() && !video)}
        >
          {saving ? "Saving…" : "Save video"}
        </Button>
        {savedUrl && !url.trim() ? (
          <span className="self-center text-sm text-muted-foreground">
            Save to remove the current video.
          </span>
        ) : null}
      </div>
      {message ? (
        <p
          role={message.error ? "alert" : "status"}
          className={
            message.error
              ? "text-sm text-destructive"
              : "text-sm text-muted-foreground"
          }
        >
          {message.text}
        </p>
      ) : null}
      {video ? (
        <iframe
          title="Offer video preview"
          src={video.embedUrl.replace("autoplay=1", "autoplay=0")}
          className="aspect-video w-full rounded-lg border border-border"
          allow="encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin"
        />
      ) : null}
    </form>
  );
}
