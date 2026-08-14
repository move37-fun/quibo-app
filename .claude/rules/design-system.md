---
paths:
  - "components/**"
  - "app/globals.css"
  - "app/**/*.css"
  - "config/theme.ts"
  - "config/material-theme.json"
  - "components.json"
---

# Design System and Styling

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.

The UI is built on **shadcn/ui — the `base-nova` style on Base UI** (`@base-ui/react`; migrated from Radix/new-york) + Tailwind v4, themed to the Quibo brand (colours derived from the logo via Material Theme Builder). Components are owned in-repo under [components/ui/](../../components/ui/); add more with `npx shadcn add <component>` (config in [components.json](../../components.json), `style: base-nova`). **Base UI note:** polymorphism uses the **`render` prop**, not Radix's `asChild` (e.g. `<Button render={<Link … />}>`); Accordion uses `multiple={false}` not `type`/`collapsible`. Style with shadcn's semantic tokens (`bg-primary`, `text-muted-foreground`, `border-border`, …) and the `cn()` helper in [lib/utils.ts](../../lib/utils.ts) — avoid raw hex and bespoke CSS. **Dark mode is admin-only** (a `.dark` wrapper in the admin shell); the marketing site is light-only.

**Premium content (Shadcn Studio Pro).** Beyond the stock `@shadcn` registry, [components.json](../../components.json) registers three **Shadcn Studio** registries — `@ss-components`, `@ss-blocks`, `@ss-themes` — for premium components, page blocks, and themes. Pull them the same way (the `shadcn` MCP server can also add/inspect them).

**Requirements:** auth comes from `EMAIL` + `LICENSE_KEY` in the **git-ignored `.env`** (build-time only, not app runtime — see `.env.example`), and Studio components may embed `images.unsplash.com` URLs (allow-listed in [next.config.ts](../../next.config.ts)). The registry serves the project's current **`base-nova`** style — verified 2026-08-04, `https://shadcnstudio.com/r/blocks/base-nova/empty-state-01.json` returns 200, as does the `new-york-v4` path. An earlier version of this rule claimed `new-york-v4` was *required*; it is not, and that claim reads as a blocker on using Studio at all.

**Slug scheme:** the registry name is the catalogue slug plus a two-digit variant — `empty-state-01`, `dashboard-header-01`, `hero-section-01`, `statistics-component-01` (variants run to at least `-06`). A bare slug 404s, and so does `hero-01`, which this rule previously gave as the example. Browse the real names at <https://shadcnstudio.com/blocks>.

**There is no chat or inbox block.** Verified 2026-08-04: every chat-shaped slug 404s, and the only chat-adjacent catalogue entries are `marketing-ui/ai-chat-bubble-component` and `marketing-ui/video-call-component`. The AdminCN template's chat page is Pro-only. For a two-pane list+thread surface, the free template's **mail app** is the reference — `shadcnstudio/shadcn-nextjs-admincn-admin-template-free`, `src/views/apps/mail/*`, MIT, so it can be adapted with its permission notice retained. That is what `components/admin/ConversationList.tsx` and `components/admin/ChatThread.tsx` are adapted from.

**Blocks are `registry:block`, so check what they write before adding one.** `empty-state-01`, for instance, installs a demo route at `app/empty-state-01/page.tsx` plus a `components/shadcn-studio/blocks/…` tree, and its component imports `@/registry/icons/icon-placeholder`, which does not exist here — an immediately broken build for six lines of dashed-border markup.

**Re-theme anything you pull to the brand** — a single amber hue and semantic tokens, no imported accent colours (Studio defaults won't match).

- **Single brand hue:** **amber `#F7B135`** is the only brand colour, mapped to shadcn's `primary` (dark ink on the amber fill via `primary-foreground`). There are **no per-trade accents** — every page is amber-primary and uniform. `secondary` / `muted` / `accent` stay neutral (warm stone) per shadcn convention.
- **Tokens:** CSS variables in [app/globals.css](../../app/globals.css) — `:root` (light), `.dark` (kept so the future app gets dark mode for free; unused by this light-only site), and the `@theme inline` block that exposes them to Tailwind. [config/theme.ts](../../config/theme.ts) is the typed mirror for JS/TSX (`THEME_COLOR`, `BRAND`, `BRAND_GRADIENT`, `SURFACE`); [config/material-theme.json](../../config/material-theme.json) is the raw export (seed `#F7B135`). **Change a colour in both `globals.css` and `theme.ts`.**
- **`--ring` is deliberately NOT `--primary`** — the one token that breaks the "brand amber everywhere" rule, and it must stay broken. `#F7B135` is **1.86:1** against a white card, where WCAG 2.2 SC 1.4.11 (AA) requires **3:1** for a focus indicator, so aliasing them left keyboard users with no visible focus on any of the 18 files that consume the token. The light `--ring` is `#B17307`: the same hue (38.4°) and saturation (92%) as the brand amber, darkened from 59% to 36% lightness — **3.94:1** on white, **3.75:1** on cream. The `.dark` block keeps `#F7B135`, which is already 9.69:1 there; darkening it in dark mode would make it worse, so the two blocks legitimately differ. `test/focus-ring-contrast.test.ts` asserts the ratio (not the hex) in both themes and will fail if either is re-aliased to `--primary`. `--ring` has no `config/theme.ts` mirror — that file holds only what JS/TSX reads.
- **Surfaces:** default **light** theme — warm cream canvas (`--background`) with white cards (`--card`); muted text via `--muted-foreground`; hairlines via `--border`; semantic `--destructive`.
- **Brand gradient:** the logo is an amber→pink swirl, so that gradient is the one irreducibly custom flourish — `--brand-gradient` plus the `.tb-mark` (gradient brandmark chip) and `.tb-glow` (hero glow) utilities at the bottom of `globals.css`. Pink (`#D40D55`) and green (`#1D9E75`) survive **only** inside this gradient, not as UI accents.
