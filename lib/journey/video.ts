/** The single walkthrough stays hosted externally; only its URL is persisted. */
export const DEFAULT_JOURNEY_VIDEO_URL = "https://youtu.be/4TYv2PhG89A";

export type JourneyVideo = {
  url: string;
  embedUrl: string;
  provider: "YouTube" | "OneDrive";
};

/** Allow recognised players only, never arbitrary HTML, scripts or iframe hosts. */
export function parseJourneyVideo(value: unknown): JourneyVideo | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    return null;
  const host = url.hostname;
  const youtube = [
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "www.youtube-nocookie.com",
    "youtube-nocookie.com",
  ].includes(host);
  const id =
    host === "youtu.be"
      ? url.pathname.slice(1)
      : youtube && url.pathname === "/watch"
        ? url.searchParams.get("v")
        : youtube && url.pathname.startsWith("/embed/")
          ? url.pathname.slice(7)
          : null;
  if (id && /^[\w-]{11}$/.test(id)) {
    return {
      url: `https://www.youtube.com/watch?v=${id}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`,
      provider: "YouTube",
    };
  }
  if (
    host === "onedrive.live.com" &&
    url.pathname === "/embed" &&
    url.searchParams.get("resid")
  ) {
    // OneDrive's generated embed URL includes the public file's access key.
    url.hash = "";
    return { url: url.href, embedUrl: url.href, provider: "OneDrive" };
  }
  return null;
}
