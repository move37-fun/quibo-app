/**
 * Appends a build-time cache-buster query to remote (http/https) asset URLs so
 * in-place Supabase Storage replacements are not masked by CDN/browser caches.
 * See EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION in .env.example.
 */

function getRemoteAssetsCacheVersion(): string {
  if (typeof process === "undefined") return "";
  return (process.env.EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION ?? "").trim();
}

/**
 * When `EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION` is set, appends `?v=` or `&v=`
 * to absolute http(s) URLs. Leaves relative paths and data URLs unchanged.
 */
export function appendRemoteAssetsCacheQuery(url: string): string {
  const cacheVersion = getRemoteAssetsCacheVersion();
  if (!cacheVersion) return url;
  if (!url.startsWith("http://") && !url.startsWith("https://")) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}v=${encodeURIComponent(cacheVersion)}`;
}
