/** Pure production access policy. The Edge middleware applies this before a route handler or token page runs. */
export type RouteDecision = "pass" | "redirect" | "closed";

const PUBLIC_PAGES = new Set([
  "/",
  "/privacy",
  "/cookie-policy",
  "/login",
  "/login/verify",
  "/auth/callback",
  "/auth/signout",
  "/robots.txt",
  "/sitemap.xml",
  "/opengraph-image",
  "/twitter-image",
]);

const PUBLIC_APIS = new Set([
  "/api/waitlist",
  "/api/events",
  "/api/twilio/incoming",
  "/api/twilio/status",
  "/api/stripe/webhook",
  "/api/bank-feed/callback",
]);

function isInside(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function routeDecision(
  pathname: string,
  method: string,
  waitlistOnly: boolean,
): RouteDecision {
  if (!waitlistOnly) return "pass";
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (PUBLIC_PAGES.has(path) || PUBLIC_APIS.has(path)) return "pass";
  if (
    isInside(path, "/admin") ||
    isInside(path, "/api/admin") ||
    isInside(path, "/api/internal") ||
    isInside(path, "/_next")
  )
    return "pass";
  // Static root assets are not app pages. Limit this to one path segment so a
  // dynamic token such as /estimate/secret.svg cannot bypass the gate.
  if (
    /^\/[^/]+\.(?:svg|png|jpg|jpeg|webp|avif|ico|woff2?|ttf|css|js|map)$/.test(
      path,
    )
  )
    return "pass";
  if (isInside(path, "/api")) return "closed";
  return method === "GET" || method === "HEAD" ? "redirect" : "closed";
}
