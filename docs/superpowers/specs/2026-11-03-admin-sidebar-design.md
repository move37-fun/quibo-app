# Admin sidebar refresh

## Intent

Bring Quibo's admin sidebar close to the ZIP's `default-layout` sidebar while retaining Quibo's navigation structure and operational badges. This continues on `feature/admin-dashboard-refresh` in its dedicated worktree.

## Goals and boundaries

- Keep the current Quibo logo, Platform and Access groups, item labels, destinations, and WhatsApp awaiting-reply count.
- Match the reference's uppercase, tracked group labels; neutral sidebar surface; filled active states; and `gap-1` spacing between nav links using Quibo's semantic colors.
- Keep Records route-driven expansion and the user's manual override. Animate its expansion/collapse like the reference.
- When the desktop sidebar is collapsed to icons, make Records open a right-side flyout containing its existing destinations. Keep every destination reachable by pointer and keyboard. Nested Records links are text-only in both views, matching the template.
- Preserve the mobile off-canvas sidebar, active route indication, accessible tooltips, and the badge's meaningful label. The account menu stays in the top bar.
- Do not copy template navigation destinations, external app loading, fake badges, or theme settings.

## Approach

Chosen: adapt `components/admin/AppSidebar.tsx` and its existing state model. The template's visual and interaction patterns can be applied without importing its larger menu data layer. Transplanting the whole sidebar would duplicate Quibo's route definitions and risk losing its WhatsApp count and Records route behavior.

## Verification

Add focused tests for active styling, Records expansion, collapsed flyout, and badge preservation. Run the project checks, then verify expanded, collapsed, and mobile states in the dedicated Edge profile with synthetic data. Capture desktop and mobile screenshots and keep the Fast Refresh server available for review.
