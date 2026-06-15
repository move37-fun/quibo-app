# Entitlement layer (payment-prep)

Implement a **thin client-side entitlement layer** so we can gate features in one place and plug in real payment logic later. The app will stay free at first; this is scaffolding only.

## Scope

### 1. Entitlement context and hook

- Add an **EntitlementContext** (and `useEntitlement()` hook) that is the single source of truth for “can this user use feature X?” in the app.
- **Initial behavior:** always grant access to every feature (no paywalls, no IAP, no API). Implementation is a no-op that returns “has access” for all feature keys.
- **API shape (example):**
  - `hasAccessToFeature(featureKey: string): boolean`
  - Optional: `entitlement: Entitlement | null` for future use (e.g. display “you have X”).
- Wrap the app (e.g. in `_layout.tsx`) with the provider so any screen can use the hook.

### 2. Types for the future model

Define types so we can implement a **GoodLinks-style** model later without refactoring call sites:

- **Purchase type:** e.g. `'one_time' | 'subscription'` (one-time App/Play Store purchase vs yearly in-app subscription).
- **Feature set / version:** a way to express “features up to year N” (e.g. numeric version or feature-set id). Used later for “buy once → everything + first year unlocked for life” and “subscription → new features for that year unlocked for life.”
- **Entitlement (optional):** type describing what the user has (e.g. one-time buyer, current subscriber, lapsed subscriber, feature set id or version). Keep it minimal; we can extend when we implement payments.

Do **not** implement purchase flows, receipt validation, paywalls, or any backend/DB changes. No Stripe, no IAP yet.

### 3. Documentation

- In README or a short doc (e.g. `docs/entitlement-model.md`), describe the **intended** GoodLinks-style model:
  - One-time purchase: app + first year of new features unlocked for life.
  - Yearly subscription: new features for that year unlocked for life; if they stop, they keep old features and can resubscribe later to unlock missed ones.
- Mention that **enforcement will be server-side** when we add payments: the client layer is for UX and structure; the server will be the authority.

### 4. Usage

- Prefer using the hook for any future feature gate (e.g. “premium” or “offline”): one place to change when we add real entitlement (from server/IAP).
- Do not add paywall UI or real gating yet; just the abstraction and types.

## Out of scope (for later)

- Database or schema changes.
- Stripe or any payment API.
- App Store / Play Store IAP, receipt validation, or paywall screens.
- Server-side entitlement checks (add when we implement payments).

## References

- Existing pattern: `EmailVerificationGuard` + auth/onboarding context (route guard + context).
- Design tokens / M3: use existing `src/constants/tokens` and design system; no new UI required for this task.
