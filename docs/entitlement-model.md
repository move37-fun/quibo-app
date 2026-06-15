# Entitlement model (intended)

This document describes the **intended** GoodLinks-style entitlement model. The app is currently free; the client has a thin entitlement layer for structure and future feature gating. Real enforcement will be server-side when we add payments.

## Model

### One-time purchase

- User buys the app once (App Store / Play Store).
- They get **the app + the first year of new features unlocked for life**.
- No recurring payment; they keep that feature set forever.

### Yearly subscription

- User subscribes yearly (in-app subscription).
- They get **new features for that year unlocked for life** (i.e. once a year’s features are released and they’re subscribed, they keep access to that year even if they cancel).
- If they stop subscribing: they keep all previously unlocked features and can resubscribe later to unlock missed years.

### Feature set / version

- Features are grouped by “year” (or feature-set id / version number).
- Entitlement is expressed as: which feature set(s) the user has access to (e.g. “up to year N”).
- One-time buyers: app + year 1. Subscribers: each subscribed year adds that year’s feature set permanently.

## Client vs server

- **Client (current):** `EntitlementContext` and `useEntitlement()` provide a single place to ask “can this user use feature X?”. Right now the implementation always returns “yes”; no paywalls or IAP.
- **Server (later):** When we implement payments, **enforcement will be server-side**. The server will be the authority for what the user has purchased or subscribed to. The client layer is for UX and structure; any sensitive or billing-related checks must be done on the server.

## Usage in the app

- Prefer `useEntitlement().hasAccessToFeature(featureKey)` for any future feature gate (e.g. “premium” or “offline”).
- When we add real entitlement (from server or IAP), we only change the context implementation; call sites stay the same.
