# Journey rail: restyle to the stepper-02 look

**Date:** 21 September 2026
**Status:** design approved in chat (Gabriel, 21 Sep 2026), pending spec review
**Scope:** a restyle of one component. Explicitly NOT a deduplication.

## What was asked, and what it resolved to

The original brief was to "convert our stepper component (progress bar) to the
shadcn/studio `stepper-02` component", applying DRY so there is "one reusable
component everywhere", and to install `@stepperize/react`.

Asked where the duplication was, Gabriel confirmed: **"the real ask is to make
the rail look like stepper-02 rather than deduplicate anything."**

That matters, because there is very little duplication to remove.
`components/journey/JourneyRail.tsx` is already a single shared component,
mounted on six surfaces:

| Surface | File |
| --- | --- |
| Estimate | `app/estimate/[token]/page.tsx` |
| Documents (bank) | `app/upload/[token]/bank/page.tsx` |
| AI review | `app/upload/[token]/review/page.tsx` |
| Questions (token) | `app/upload/[token]/questions/page.tsx` |
| The close | `app/upload/[token]/return/page.tsx` |
| Questions (dashboard) | `app/dashboard/questions/page.tsx`, five mounts |

plus `components/journey/JourneyRailClient.tsx`, a `"use client"` wrapper that
renders the same component inside the calculator.

So this is a restyle with an extracted primitive, not a refactor.

## Why the supplied component cannot be adopted as written

Four blockers, each verified against the tree rather than inferred.

### It is a client component that owns step state

The supplied file is `'use client'` with React context, `useState`, `useEffect`
and a `matchMedia` listener, and it holds the current step in
`@stepperize/react`'s store. `JourneyRail`'s own doc comment states the opposite
requirement: "Plain function component: no hooks, no data access, no
`server-only` in its graph, so a Server Component page and the client calculator
can both render it." Six server-rendered pages depend on that.

More fundamentally, our step state is **the URL**. Each station is a separate
route. `StepperTrigger`'s `onClick={() => stepper.navigation.goTo(step.id)}`
would move the indicator and navigate nowhere, so the rail would misreport where
the subbie is.

### It would violate an enforced test

`test/no-soft-nav-into-internal-routes.test.ts` exists and is enforced. Every
rail destination is under `/upload`, whose paths **are credentials**
(`CONSENT.CREDENTIAL_ROUTE_PREFIXES`). The rail uses plain anchors specifically
so navigation is a document load: a soft navigation would carry a resident
`fbevents.js` onto a credentialed URL. A `<button onClick>` cannot satisfy that.

`test/no-function-props-from-server-components.test.ts` is also enforced, and
the supplied component takes an `onValueChange` function prop.

### Its accessibility semantics assert something false

`role="tablist"` / `role="tab"` / `aria-controls="stepper-panel-<id>"` promises
that the panel exists in this document and that activating the tab reveals it
without navigating. Neither holds. Clicking performs a full page load, and on
production several stations 404 outright, because `/review` and `/return` exist
only when `TOKEN_JOURNEY_STEPPED` is on.

`JourneyRail`'s current `<ol>` / `<li>` with `aria-current="step"` is the
correct pattern for progress across pages, and it stays.

### `@stepperize/react` would be negative value here

It is not installed today. Its purpose is owning step state and moving between
steps. Our station states are computed server-side in
`lib/journey/stations.ts` (`journeyStationsFrom`) from **database artefacts**.
Importing it would mean carrying a state machine we overwrite on every render
and a `goTo` we never call, and paying `'use client'` on six pages for it.

**Decision: do not install it.**

Recorded for later, because the question was reasonable: there are two places in
this codebase that genuinely are stepper-shaped, `CALC_STEPS` in
`lib/calculator/steps.ts` driving client step state in `components/Calculator.tsx`,
and `ExpenseFormPage`'s `sweep` presentation, a true one-at-a-time wizard. Both
already have working state machines, and the calculator's has documented restore
behaviour in `clampStep`. Replacing either is separate work with its own risk,
not something to fold into a restyle.

## Vertical mode: kept, contrary to the first draft of this design

The first draft dropped vertical orientation as unnecessary. That was wrong, and
the correction is recorded here rather than quietly applied.

What is genuinely unwanted is the **mechanism**: `matchMedia` plus `useState`
plus `useEffect` forces `'use client'` and risks a hydration mismatch. The
**capability** is worth having, and Tailwind gives it in pure CSS with no
JavaScript: `flex-col md:flex-row` on the nav, with the separator switching
between `h-0.5 flex-1` and `w-0.5 h-12`. Same behaviour, none of the cost.

So the primitive supports `orientation` and a CSS-only responsive variant.

**`JourneyRail` nonetheless passes horizontal at every width, deliberately.**
Five stations stacked vertically adds roughly 240px above the fold on mobile,
and this exact page has already had that complaint: the comment at
`app/upload/[token]/questions/page.tsx:428-433` records that "three open lists
push the first question a screen and a half down", which is why
`ParseProgressList` is collapsed on that mount. A vertical rail would
reintroduce the problem one screen higher. Building the capability and
defaulting it off means flipping one prop if mobile testing disagrees.

## Design

### Files

- **`components/ui/stepper.tsx`** (new). The stepper-02 look as a stateless,
  server-safe primitive. Exports `Stepper`, `StepperNav`, `StepperItem`,
  `StepperIndicator`, `StepperTitle`, `StepperSeparator`.
- **`components/journey/JourneyRail.tsx`** (modified). Composes the primitive.
  **Its public API does not change** (`{ stations: JourneyRailModel[] }`), so all
  six mount sites and `JourneyRailClient` are untouched.

Per `components.json`, the `ui` alias is `@/components/ui`, the style is
`base-nova` and the icon library is `lucide`.

### What is dropped from the supplied file

`StepperTrigger`, `StepperPanel`, `StepperContent`, `useStepper`, `useStepItem`,
the `StepperContext` and `StepItemContext` providers, the `indicators` override
map, the `loading` state, and the `matchMedia` orientation effect. Nothing in
this codebase has panels, a loading step, or a need for runtime orientation.

### State model

Three states, passed as a prop, matching `JourneyStationState` exactly:

| Ours | stepper-02 equivalent | Rendering |
| --- | --- | --- |
| `done` | completed | filled `primary`, `primary-foreground` tick |
| `current` | active | filled `primary` plus `ring-2 ring-primary/30 ring-offset-3` |
| `upcoming` | inactive | `bg-muted`, muted number |

⚠️ `passed_without_sending` appears in `components/journey/JourneyRail.test.tsx`
and **nowhere in `lib/` or `components/`**, so it is a negative guard asserting
the rail never renders it, not a fourth state. It stays a negative guard.

### Visual change

Per station, today's 1.5px bar plus label beneath becomes a `size-8 rounded-md`
indicator with the title beneath it (`flex flex-col gap-2.5`), with a separator
line joining adjacent indicators. `rounded-md` rather than a circle, because the
ask is to look like stepper-02.

Styling uses semantic tokens only (`primary`, `primary-foreground`, `muted`,
`border`, `ring`, `background`), never the raw amber hex. **No `globals.css`
changes are required**: every token already exists.

### Navigation

A station with `nav` renders its indicator and title inside a plain `<a>`; a
station without renders them as static content. Anchors only, never `<Link>` or
`router.push`, per the enforced test above. `nav` stays the plain serialisable
`{ kind: "href"; href: string }` it is today.

### What must not change

- No hooks and no `"use client"` in `JourneyRail`'s graph.
- Plain anchors for every destination.
- No function props.
- **No figures.** The rail is reachable from a link with no account behind it,
  so it says where the case is and never what it is worth.
- The caption below the rail, `journeyCaption(current, CASE_RESPONSE_TIME)`,
  stays exactly as it is.
- `JourneyRail`'s props.

## Testing

`components/journey/JourneyRail.test.tsx` (164 lines) asserts DOM structure
positionally: `item.children[1]?.getAttribute("data-slot")`,
`'[data-state="current"] span:first-child'`, `span:last-child`. A restyle
invalidates those by construction, so they are rewritten to assert behaviour:

1. One indicator and one title per station, for five stations.
2. `aria-current="step"` on the current station and on no other.
3. A station with `nav` renders an anchor with that `href`; a station without
   renders no anchor.
4. The caption renders for the current station.
5. No figure appears anywhere in the output.
6. The existing `passed_without_sending` negative guard still holds.
7. Each of the three states renders its own `data-state`, so a future style
   change cannot silently collapse two states into one appearance.

Rewriting a test to match a restyle is legitimate; weakening one is not. Each
rewritten assertion must be checked against the plausible wrong implementation
before it is trusted.

## Out of scope

- The sweep progress bar in `ExpenseFormPage` (`role="progressbar"`, "1 of 12").
  Confirmed out by Gabriel: this is a restyle, not a deduplication.
- `journeyCaption`, `lib/journey/stations.ts`, and the station model.
- Any page file.
- Installing `@stepperize/react`.
- Turning the multi-page journey into one page with tab panels. That would move
  per-route server gating into the client on the flow that takes payment, and is
  a product decision, not a component swap.

## Risks

- **Mobile legibility at 375px.** Five `size-8` indicators is 160px of
  indicator; the titles beneath will wrap to two lines. Must be checked at
  375px rather than assumed. The CSS-only vertical mode is the escape hatch.
- **Six mount sites, one component.** The API is unchanged, so the blast radius
  is styling only, but the rail appears on the paid close
  (`/upload/[token]/return`), so it should be eyeballed there specifically.
- **`JourneyRailClient` renders this from a client component.** Any accidental
  `server-only` import in the new primitive's graph breaks the calculator, and
  the failure would appear at build time rather than in the unit suite.
