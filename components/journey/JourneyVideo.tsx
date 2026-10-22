"use client";

import { PlayCircle } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CUSTOMER_JOURNEY_VIDEO_ENABLED } from "@/config/journey-video";
import { type JourneyVideo, parseJourneyVideo } from "@/lib/journey/video";

type VideoControls = { open: () => void; afterUpload: () => void };
const VideoContext = createContext<VideoControls | null>(null);

/** The Documents manager shares its upload event with the hero's video dialog. */
export function useJourneyVideo() {
  return useContext(VideoContext);
}

/** One dialog per page; completion polls never control or interrupt playback. */
export function JourneyVideoProvider({
  children,
  caseId,
}: {
  children: ReactNode;
  caseId?: string | null;
}) {
  if (!CUSTOMER_JOURNEY_VIDEO_ENABLED) return children;
  return (
    <EnabledJourneyVideoProvider caseId={caseId}>
      {children}
    </EnabledJourneyVideoProvider>
  );
}

function EnabledJourneyVideoProvider({
  children,
  caseId,
}: {
  children: ReactNode;
  caseId?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [video, setVideo] = useState<JourneyVideo | null>(null);
  const [failed, setFailed] = useState(false);
  const shownFor = useRef<string | null | undefined>(undefined);
  // A non-secret case id, never the bearer token, scopes this functional preference.
  const storageKey = caseId ? `quibo.walkthrough.${caseId}` : null;

  function show(automatic: boolean) {
    if (automatic && shownFor.current === storageKey) return;
    try {
      if (automatic && storageKey && localStorage.getItem(storageKey)) return;
      if (storageKey) localStorage.setItem(storageKey, "shown");
    } catch {
      // Private browsing/storage restrictions must not block the walkthrough.
    }
    shownFor.current = storageKey;
    // Clear before opening so a replaced video cannot briefly mount its old URL.
    setVideo(null);
    setFailed(false);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    // Fetch on each opening so an admin replacement needs no client cache reset.
    void fetch("/api/journey-video", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Video unavailable");
        const body = await response.json();
        const parsed = parseJourneyVideo(body.url);
        if (!parsed) throw new Error("Invalid video");
        if (!controller.signal.aborted) setVideo(parsed);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [open]);

  return (
    <VideoContext.Provider
      value={{ open: () => show(false), afterUpload: () => show(true) }}
    >
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl"
          finalFocus={() =>
            document.querySelector<HTMLButtonElement>(
              "[data-journey-video-trigger]",
            )
          }
        >
          <DialogHeader className="pr-8">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              Your Quibo walkthrough
            </p>
            <DialogTitle className="text-xl leading-tight sm:text-2xl">
              From your statements to your tax refund
            </DialogTitle>
            <DialogDescription>
              See how we check your statements, what you’ll need to confirm, and
              how to get your return ready for HMRC.
            </DialogDescription>
          </DialogHeader>
          {/* Unmount immediately on close, including during the exit animation. */}
          {open && video ? <JourneyVideoPlayer video={video} /> : null}
          {open && !video && !failed ? (
            <p
              data-slot="journey-video-loading"
              role="status"
              className="rounded-lg bg-muted p-6 text-center"
            >
              Loading the video…
            </p>
          ) : null}
          {failed ? (
            <p role="alert">
              We couldn’t load the video. Close this window and try again.
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            You can close this window and watch again at any time. If your files
            are still being checked, processing continues in the background.
          </p>
          <div className="flex justify-end">
            <DialogClose render={<Button variant="outline" />}>
              Close video
            </DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    </VideoContext.Provider>
  );
}

/** Reused by the customer dialog and the admin's preview of the same player. */
export function JourneyVideoPlayer({ video }: { video: JourneyVideo }) {
  return (
    <div className="space-y-2">
      <iframe
        data-slot="journey-video-player"
        title="Quibo video walkthrough"
        src={video.embedUrl}
        className="aspect-video w-full rounded-lg border border-border bg-muted"
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin"
      />
      <p className="text-xs text-muted-foreground">
        If playback doesn’t start, press Play. You can also{" "}
        <a
          href={video.url}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4"
        >
          watch on {video.provider}
        </a>
        .
      </p>
    </div>
  );
}

/** Later stations can reopen the walkthrough without an upload provider. */
export function JourneyVideoTrigger() {
  const video = useJourneyVideo();
  if (!CUSTOMER_JOURNEY_VIDEO_ENABLED) return null;
  if (!video)
    return (
      <JourneyVideoProvider>
        <JourneyVideoTrigger />
      </JourneyVideoProvider>
    );
  return (
    <Button
      type="button"
      variant="subtle-link"
      className="h-auto w-fit p-0 text-sm underline underline-offset-4"
      data-journey-video-trigger
      onClick={video.open}
    >
      <PlayCircle aria-hidden className="size-4" />
      Watch the walkthrough
    </Button>
  );
}
