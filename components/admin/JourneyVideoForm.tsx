"use client";

import { useState } from "react";
import { JourneyVideoPlayer } from "@/components/journey/JourneyVideo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseJourneyVideo } from "@/lib/journey/video";

/** Edit the one external video, previewing the same embed used in the case journey. */
export function JourneyVideoForm({
  initialUrl,
  available,
}: {
  initialUrl: string;
  available: boolean;
}) {
  const [url, setUrl] = useState(initialUrl);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    error: boolean;
    text: string;
  } | null>(null);
  const video = parseJourneyVideo(url);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!video || saving || !available) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/journey-video", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: video.url }),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error || "The video could not be saved.");
      setUrl(body.url);
      setMessage({
        error: false,
        text: "Video saved. Customers will see it the next time they open the walkthrough.",
      });
    } catch (error) {
      setMessage({
        error: true,
        text:
          error instanceof Error
            ? error.message
            : "The video could not be saved. Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="max-w-3xl space-y-5">
      <div className="space-y-2">
        <Label htmlFor="journey-video-url">Video URL</Label>
        <Input
          id="journey-video-url"
          type="url"
          value={url}
          disabled={saving}
          onChange={(event) => {
            setUrl(event.target.value);
            setPreview(false);
            setMessage(null);
          }}
          aria-describedby="journey-video-help"
          aria-invalid={!video}
          required
        />
        <p id="journey-video-help" className="text-sm text-muted-foreground">
          Paste a YouTube video link, including youtu.be links, or a OneDrive
          embed URL. In OneDrive, choose Embed and copy the URL from the
          generated iframe’s src attribute. The video must be viewable without
          signing in.
        </p>
        <p className="text-sm text-muted-foreground">
          This is the single walkthrough shown after uploads and reopened from
          Documents, Questions and Return. Video files stay with their hosting
          provider.
        </p>
        {!video ? (
          <p role="alert" className="text-sm text-destructive">
            Enter a YouTube video URL or a OneDrive embed URL.
          </p>
        ) : null}
      </div>
      {!available ? (
        <p role="alert" className="text-sm text-destructive">
          Video settings are unavailable. Check the database connection and
          apply the journey video migration before saving.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={!video || saving || !available}>
          {saving ? "Saving…" : "Save video"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!video || saving}
          onClick={() => setPreview(!preview)}
        >
          {preview ? "Close preview" : "Preview video"}
        </Button>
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
      {preview && video ? <JourneyVideoPlayer video={video} /> : null}
    </form>
  );
}
