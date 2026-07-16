# Design System and Styling

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.

The UI is built on **shadcn/ui** (Radix primitives + Tailwind v4), themed to the Quibo brand (colours derived from the logo via Material Theme Builder). Components are owned in-repo under [components/ui/](../../components/ui/); add more with `npx shadcn add <component>` (config in [components.json](../../components.json)). Style with shadcn's semantic tokens (`bg-primary`, `text-muted-foreground`, `border-border`, …) and the `cn()` helper in [lib/utils.ts](../../lib/utils.ts) — avoid raw hex and bespoke CSS.

- **Single brand hue:** **amber `#F7B135`** is the only brand colour, mapped to shadcn's `primary` (dark ink on the amber fill via `primary-foreground`). There are **no per-trade accents** — every page is amber-primary and uniform. `secondary` / `muted` / `accent` stay neutral (warm stone) per shadcn convention.
- **Tokens:** CSS variables in [app/globals.css](../../app/globals.css) — `:root` (light), `.dark` (kept so the future app gets dark mode for free; unused by this light-only site), and the `@theme inline` block that exposes them to Tailwind. [config/theme.ts](../../config/theme.ts) is the typed mirror for JS/TSX (`THEME_COLOR`, `BRAND`, `BRAND_GRADIENT`, `SURFACE`); [config/material-theme.json](../../config/material-theme.json) is the raw export (seed `#F7B135`). **Change a colour in both `globals.css` and `theme.ts`.**
- **Surfaces:** default **light** theme — warm cream canvas (`--background`) with white cards (`--card`); muted text via `--muted-foreground`; hairlines via `--border`; semantic `--destructive`.
- **Brand gradient:** the logo is an amber→pink swirl, so that gradient is the one irreducibly custom flourish — `--brand-gradient` plus the `.tb-mark` (gradient brandmark chip) and `.tb-glow` (hero glow) utilities at the bottom of `globals.css`. Pink (`#D40D55`) and green (`#1D9E75`) survive **only** inside this gradient, not as UI accents.
