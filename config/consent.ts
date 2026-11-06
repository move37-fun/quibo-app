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
   * `/admin` is the internal staff surface and `/login` is a *shared* sign-in
   * page (any role lands there) — neither has a data subject the marketing
   * consent layer is meant to protect. `/login` STAYS here now that customers
   * genuinely sign in on it (the sign-in surface no longer rides
   * `ADMIN_DASHBOARD_ENABLED` — see config/auth-surface.ts): suppression means
   * no Pixel and no non-essential cookie is set there at all, which is the
   * privacy-preserving direction. Removing it would START tracking on the
   * sign-in page, the opposite of what the `/dashboard` removal fixed — that
   * one un-suppressed a page where a customer is being shown their own case,
   * not one where nothing fires either way.
   *
   * `/dashboard` USED to be here too, but
   * only because it was a staff-only placeholder behind
   * `ADMIN_DASHBOARD_ENABLED`. It came OUT in Task 9, ahead of the customer
   * dashboard itself landing in Task 11, so there was never a commit where a
   * real customer sat on `/dashboard` with consent still suppressed there.
   * As of Task 11, `app/dashboard/page.tsx` gates on its own
   * `CUSTOMER_DASHBOARD_ENABLED` (config/customer-dashboard.ts) and renders
   * the real customer case overview — a real data subject is now on this
   * route, so it stays out of this list. See .claude/rules/consent.md.
   *
   * DELIBERATELY DIVERGES from the `middleware.ts` matcher since Task 9: that
   * matcher is `/admin`, `/login`, `/dashboard`, `/api/admin` and answers "does
   * this route need its Supabase session cookie refreshed" — `/dashboard`
   * belongs there because a signed-in customer needs the refresh too. This
   * list answers "is this route staff-only", so `/dashboard` does not belong
   * here anymore. Within what IS shared, the two aren't byte-identical either:
   * the matcher's `/login` entry matches only the exact path, while this
   * list's segment-aware match (lib/consent/routes.ts) also covers `/login/*`.
   */
  INTERNAL_ROUTE_PREFIXES: ["/admin", "/login"],

  /**
   * Routes whose PATH IS ITSELF A SECRET.
   *
   * ⛔ FINDING 15, 10 Sep 2026. The Meta Pixel's PageView payload carries the
   * full document URL, and these paths ARE credentials: `/upload/<token>` opens
   * a subbie's case for 90 days, `/estimate/<token>` is deliberately THE SAME
   * token (one token, so revoking it shuts both doors), and `/connect/<token>`
   * is the bank-feed link. `/go/<id>` is a first-party redirect credential
   * that resolves to one of these links. None was on any suppression list, so every subbie who
   * granted analytics handed Meta a live credential to their own documents.
   *
   * ⚠️ SEPARATE FROM `INTERNAL_ROUTE_PREFIXES`, AND THE TWO MUST NEVER BE
   * MERGED. That list also suppresses the consent BANNER, which is right for
   * staff — "staff are not the data subjects" — and wrong here: a subbie on
   * their own upload page IS the data subject and must still be offered a
   * choice. Folding these together would stop collecting consent from every
   * customer who lands on a token link, trading a privacy bug for a PECR one.
   * This list suppresses ANALYTICS ONLY (lib/consent/context.tsx).
   *
   * ⚠️ A NEW TOKENISED ROUTE MUST JOIN THIS LIST. There is no way to derive
   * "this path is a secret" from the router, so it is a list, and
   * test/no-soft-nav-into-internal-routes.test.ts is what stops a public page
   * carrying a resident pixel into one.
   */
  CREDENTIAL_ROUTE_PREFIXES: [
    "/upload",
    "/estimate",
    "/connect",
    "/go",
    "/cis-refund-upfront/checkout/complete",
    "/cis-refund-guided/checkout/complete",
    "/cis-refund-guided/thank-you",
    // Development offer previews may carry the same private upload token.
    "/dev/upfront-payment-preview",
    "/dev/guided-payment-preview",
  ],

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
    /**
     * One-line version for the slim bar, which has no room for BODY. BODY is
     * still shown in full inside the "Manage preferences" dialog, so the full
     * disclosure is one click away rather than gone. Keep this accurate about
     * BOTH halves — strictly necessary cookies AND the consent-based ones — or
     * the bar stops being a lawful basis on its own.
     */
    BODY_SHORT:
      "We use cookies to make Quibo work, and (with your consent) to measure our marketing.",
    ACCEPT: "Accept",
    REJECT: "Reject",
    MANAGE: "Manage preferences",
    SAVE: "Save preferences",
    NECESSARY_LABEL: "Strictly necessary",
    NECESSARY_DESC:
      "Required for the site to function. Always on: these never track you for advertising.",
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
