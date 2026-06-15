# i18n hard-coded literals audit

This report tracks remaining user-facing hard-coded literals found in runtime code.

## must_translate

- `src/screens/place.tsx`
  - `dialogTitle: "Open in Maps"`
  - `dialogMessage: "Choose a map app for directions"`
  - `cancelText: "Cancel"`
  - Reason: map-link dialog copy is user-facing in the app flow.

- `src/components/landing/LandingLayout.tsx`
  - Navbar/footer labels and legal/download labels.
  - Footer tagline and copyright text.
  - Reason: visible navigation and legal text on landing pages.

- `src/components/landing/MaintenanceContent.tsx`
  - Maintenance title/body/button.
  - Reason: full-page user-facing copy.

- `src/components/landing/PressKitContent.tsx`
  - `accessibilityLabel="Contact us"`
  - Reason: user-facing a11y text, should be localized.

## intentional_literal

- `src/components/landing/LandingHomeContent.tsx`
  - Long-form marketing copy and feature blocks currently authored in English.
  - Reason: product copy intentionally maintained as a single canonical text source for now; tracked by allowlist and can be moved to locales later.

- `src/components/landing/PressKitContent.tsx`
  - Most press-kit editorial copy and section content.
  - Reason: press/PR copy intentionally authored in English as canonical media text for now; tracked by allowlist and can be moved to locales later.

## not_user_facing

- `src/__tests__/**`
  - Test fixture strings and mock labels.
  - Reason: test-only.

- `src/lib/locales/**`
  - Locale values themselves.
  - Reason: translation source of truth.

- Developer logs/comments/types
  - `console.*`, JSDoc text, type-only literals.
  - Reason: not rendered to users.
