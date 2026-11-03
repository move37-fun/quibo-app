# Admin top bar refresh

## Intent

Bring Quibo's admin top bar closer to the supplied Admincn template while keeping the useful breadcrumb trail and Quibo's existing admin-only theme behavior.

## Goals and boundaries

- Keep the sidebar trigger and command palette search on the left of the top bar.
- Move the breadcrumb into the shared page-content wrapper, directly above each page's section header. It should scroll with the page content, independently of the sticky top bar.
- Use the ZIP's `default-layout` shell: a light page canvas and a sticky, rounded, bordered navbar card with a blurred backdrop near the top. Keep its left/right grouping, separator, ghost search trigger and compact spacing. Keep full-width admin content because Quibo's tables need it.
- Move the account avatar menu from the sidebar footer to the top-right of the top bar. Preserve the verified email, profile link, role display, sign-out action, and current theme choices.
- Put a separate icon button beside the avatar to switch the displayed admin theme directly between light and dark. Starting from System, choose the opposite of the resolved appearance. Keep System available in the account menu.
- Start new admin sessions in light mode; retain any explicit stored light, dark or System preference.
- Keep dark styling scoped to `/admin`; do not add the template's demo-only activity, notification, or customization controls.
- Preserve responsive sidebar behavior, keyboard access, visible focus states, and stable first render.

## Approach

Chosen: extract the existing account menu into a reusable top-bar component and add a focused mode-toggle component that uses `AdminThemeProvider`. Move the shared breadcrumb from the top bar into the admin content wrapper, so every page gets the same placement without editing individual pages. A visual relocation of the sidebar footer would tie placement to sidebar state; copying the menu into the header would duplicate its behavior.

## Implementation and verification

Keep this work on `feature/admin-dashboard-refresh` in its dedicated worktree. Update `AppSidebar` to render navigation only, then render the account menu and theme toggle in `app/admin/layout.tsx`, with the breadcrumb at the top of its content wrapper. Check menu actions, theme persistence and mobile layout with focused tests; run the project checks and verify desktop/mobile in the Edge testing profile. Capture screenshots with synthetic data, then keep the Fast Refresh server running for review.
