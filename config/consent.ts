/**
 * Cookie-consent configuration — the single source of truth for the consent
 * layer. Cookie name, expiry, category keys, the Meta Pixel event we're allowed
 * to fire, and every copy string live here so nothing is a scattered magic
 * string. Change consent behaviour or wording here, not in the components.
 *
 * Compliance note (UK PECR / GDPR): `analytics_ads` defaults to NOT granted and
 * is never pre-ticked. The Meta Pixel is gated on it — see components/consent.
 */

export const CONSENT = {
  /** First-party cookie that stores the choice — the defensible PECR artifact. */
  COOKIE_NAME: "quibo_consent",
  /** ~6 months. Re-prompt cadence once a stored choice expires. */
  COOKIE_MAX_AGE_DAYS: 182,
  /** Bumped if the stored shape or the categories on offer change. */
  VERSION: 1,

  /**
   * Routes where the consent layer does not apply. On these paths the banner
   * never renders and analytics is never granted, whatever the stored cookie
   * says.
   *
   * Only `/admin` is unambiguously an internal staff surface. `/login` is a
   * *shared* sign-in page (any role lands there) and `/dashboard` is where a
   * signed-in **customer** lands (app/dashboard/page.tsx) — both are
   * suppressed here only because they are currently placeholders behind
   * `ADMIN_DASHBOARD_ENABLED` (default false), with no real data subject able
   * to reach them yet. REVISIT WHEN THE CUSTOMER DASHBOARD SHIPS: from that
   * point `/dashboard` has a real customer on it and needs the banner (and a
   * working "Cookie settings" control) back — see .claude/rules/consent.md.
   *
   * Roughly mirrors the `middleware.ts` matcher (`/admin`, `/login`,
   * `/dashboard`, minus `/api/admin`, which renders no client components) —
   * keep the two in step, though they aren't byte-identical: the matcher's
   * `/login` entry matches only the exact path, while this list's
   * segment-aware match (lib/consent/routes.ts) also covers `/login/*`.
   */
  INTERNAL_ROUTE_PREFIXES: ["/admin", "/login", "/dashboard"],

  /**
   * Categories. `necessary` is always on and shown locked (no toggle);
   * `analytics_ads` is the single opt-in that gates the Meta Pixel.
   */
  CATEGORIES: {
    NECESSARY: "necessary",
    ANALYTICS_ADS: "analytics_ads",
  },

  /**
   * The Meta Pixel events this layer is permitted to fire: base PageView (every
   * page while consent holds) and Lead (once, at successful lead capture). NO
   * other events (no CompleteRegistration / Purchase / custom), and NEVER any
   * monetary or tax figures as event parameters — both are bare events.
   */
  PIXEL_EVENT: "PageView",
  LEAD_EVENT: "Lead",

  COPY: {
    TITLE: "Your privacy",
    BODY: "We use strictly necessary cookies to make Quibo work. With your consent we also use analytics and advertising cookies (Meta Pixel) to measure and improve our marketing. You can change your choice at any time.",
    ACCEPT: "Accept",
    REJECT: "Reject",
    MANAGE: "Manage preferences",
    SAVE: "Save preferences",
    NECESSARY_LABEL: "Strictly necessary",
    NECESSARY_DESC:
      "Required for the site to function. Always on — these never track you for advertising.",
    NECESSARY_LOCKED: "Always on",
    ANALYTICS_ADS_LABEL: "Analytics & advertising",
    ANALYTICS_ADS_DESC:
      "Lets us load the Meta Pixel to measure marketing performance. Off unless you turn it on.",
    REOPEN_TRIGGER: "Cookie settings",
  },
} as const;

export type ConsentCategory =
  (typeof CONSENT.CATEGORIES)[keyof typeof CONSENT.CATEGORIES];

/** The persisted cookie payload. `necessary` is implicit (always true). */
export interface ConsentValue {
  v: number;
  analytics_ads: boolean;
  /** Epoch ms the choice was recorded. */
  ts: number;
}
