# Corrections log — full narratives

## 4 Nov 2026: Admin tables need consistent inner padding

Several admin tables touched the horizontal edges of their containing cards, disclosure panels or dialogs. A shared CSS rule expanded every `admin-table` beyond the parent's padding with negative margins; local overrides had only fixed the lead Documents, AI cost Request Details and merchant transaction tables. Gabriel clarified that the same inner spacing is needed wherever this pattern occurs. Removing the shared expansion lets card and dialog padding apply consistently, and makes the local overrides unnecessary. The merchant disclosure keeps a separate top gap below its divider. At 360px viewport width, the narrower footer initially reduced pagination from five page numbers to three; tighter navigation spacing and a 265px compact threshold retain five numbers without page overflow. Edge checks covered the admin home card, lead Documents, AI cost and merchant disclosures, document details dialog, batch review card and mobile widths. The live rule is in `.claude/rules/admin-dashboard.md`.

## 4 Nov 2026: Viewport-height lead Messages hid the desktop profile card

The first viewport-height pass for the lead Messages tab changed the profile grid to a flex row and hid its aside at every width. It kept the page within the viewport but made the chat span the full content width, unlike the other lead tabs, and removed the user card on desktop. Gabriel clarified that Messages should fill the available **height within the existing two-column layout**. At `xl` widths the Messages view now retains the 320px profile column and confines the chat to the right column. At 1440px wide, Edge measured a 320px aside and a chat starting at x=624; at 900px and 700px viewport heights the document stays exactly viewport-height. On the shorter screen, the profile column and message list scroll internally. Below `xl`, the focused chat layout remains to avoid stacking the full profile above the conversation. The live rule is in `.claude/rules/admin-dashboard.md`.

## 3 Nov 2026: Lead Messages did not look like the Chat pane

The main Chat view and lead Messages tab already rendered the same `ChatThread`, but the lead page surrounded it with an extra Card heading and a separate 384px scroll box. Gabriel asked for the Chat pane's layout in the lead tab. Both surfaces now use `ChatPanel` for the outlined, viewport-height surface; the lead tab renders one thread directly inside it. Message filtering remains lead-specific, and the shared `ChatThread` continues to own the contact header, message scroll area and composer. A development-only synthetic preview uses the same pane for desktop and mobile visual review.

## 3 Nov 2026: Admin pagination mobile spacing

After consolidating pagination in `AdminTablePagination`, Gabriel asked for one numbered layout everywhere and the horizontal centering shown by Shadcn Studio's `pagination-15`. Copying that component's 24px flex gap made the footer too loose on mobile compared with the ZIP's default admin dashboard, whose pagination uses a 12px gap. Later, he pointed out that some footers sat outside their table outlines: the footer was shared, but its placement was still owned by each caller. `AdminTable` now owns the table outline and footer and accepts controlled paging state. Container-width rules center the navigation when it moves to a lower row, including at a 507px viewport. A 715px-wide footer keeps the entry count right-aligned; below 520px, the count gets its own centered row so it is centered within a 423px container rather than only in the remaining space beside the selector. A `ResizeObserver` switches the numbered window from five to three only when the inner navigation width reaches 300px; Edge showed five numbers without overflow at 360px viewport width and at a 543px parent, and three at 320px. The shared footer shows the requested “Showing X to Y of Z entries” wording. Leads and Documents were checked in Edge at desktop, intermediate and mobile widths.

## 7 Oct 2026: Transaction modal failed after switching from Overview

Gabriel reported "Couldn't load transaction details" when opening a document modal. The server page loaded transaction reviews only for an initial `?tab=documents` request, but `LeadDetailTabs` changes local state and calls `history.replaceState` without reloading server props. Starting on Overview and clicking Documents therefore passed undefined review data into every statement modal. A regression test renders the real server page's tab subtree, clicks Documents and opens a file; it reproduced the missing transaction row before the fix. Transaction reviews now load with the document list regardless of the initial tab, preserving local tab switching and narrow display-only client props. Read failures still remain distinct from missing or empty transaction data.

## 7 Oct 2026: Document transaction review belonged inside the modal

Gabriel clarified that the requested document modal must display transaction details directly, rather than link to the separate batch review screen. The modal now contains the four requested columns, filtered by source document index, and buttons with explanations for file viewing, reparsing, categorisation and jumping to the table. Filename underlining is removed from the document list. Gabriel subsequently requested file viewing through the modal header: its filename underlines and reveals an external-link icon on hover or keyboard focus, opens the audited original file in a new tab, and replaces the separate View file button. The filename remains stable during opening and errors. Original model proposals remain distinct from later staff overrides. Review caught two reader edge cases: malformed saved parses can throw, and the existing batch reader omits blocked statement families. A dedicated read-only admin reader catches unavailable data and inspects every individually reconciled document, preserving pending/held file states without changing categorisation or claim gates. Regression tests cover source indices, original AI reasoning, blocked-family visibility and malformed reads.

## 7 Oct 2026: CIS file sizes missing from the admin Documents table

Gabriel reported empty CIS file sizes after the document table redesign. Uploads already store `size` and `type` in `cis_documents.files`, but `listCisFiles` returned only `name` and `path`; its historical storage-listing fallback also dropped object metadata. The table therefore received no size even when one existed. Preserve only the approved display metadata from the manifest, and read `metadata.size` and `metadata.mimetype` from storage for historical flat uploads. Keep manifest ordering and the locked-empty-manifest guard unchanged. Regression tests cover both sources, missing metadata, zero bytes, and the guard. The scoped trap is recorded in `.claude/rules/admin-dashboard.md`.

## 7 Oct 2026: Admin capture amounts displayed at one hundredth of their value

Gabriel reported that the staging lead Answers tab showed £28.00 per month for a £2,800 calculator answer. `captureAnswersFor` stores monetary capture values in pounds with GBP units, but `LeadAnswers.describeEntry` passed them directly to `formatPence`. Both the latest capture summary and submission history used that formatter. Convert capture pounds to rounded integer pence at the display boundary; leave saved answers and the statement/live-question pence formatters intact. A regression test using the real capture producer covers £2,800 monthly pay, decimal yearly expenses, zero assets and plain GBP in both presentations, alongside an unchanged statement amount. The trap is recorded in `.claude/rules/admin-dashboard.md`.

The running trap list itself lives in [CLAUDE.md](../CLAUDE.md)'s **Corrections & gotchas**
section, compressed to the tight *Trap → why it silently breaks → do instead* shape that section
asks for. This file keeps the **full narrative** for each entry — the evidence, the dates, the
specific incident — moved here on 7 Sep 2026 to get CLAUDE.md under the ~40,000-char size at which
a single loaded memory file warns.

Nothing here is superseded: if an entry in CLAUDE.md and an entry here disagree, CLAUDE.md is the
current claim and this is the history behind it.

## Full entries, as they stood on 7 Sep 2026


A running list of mistakes to not repeat. **Append whenever a correction is given**, each as
a tight **Trap → why it silently breaks → do instead** entry (the shape below).

**Where a new entry goes.** If the trap bites while you are *editing a file*, it belongs in
the path-scoped rule that matches those paths — it then loads with that code instead of in
every session. Only traps that bite while *running a command*, or while reading the docs
themselves, stay here: no triggering file is open when those fire, so scoping them would
hide them exactly when they matter. Rules currently holding traps: [filing](../.claude/rules/filing.md), [migrations](../.claude/rules/migrations.md), [calculator](../.claude/rules/calculator.md), [privacy](../.claude/rules/privacy.md), [deployment](../.claude/rules/deployment.md), [rates](../.claude/rules/rates.md), [routing](../.claude/rules/routing.md), [consent](../.claude/rules/consent.md), [document-intake](../.claude/rules/document-intake.md), [lead-capture](../.claude/rules/lead-capture.md).

- **Believing a "built but not mounted" line without grepping for the import** — these entries are written the day a component merges dark and are never revisited when it gets wired, so they rot in the one direction that matters. Both [CLAUDE.md](../CLAUDE.md) and [.claude/rules/document-intake.md](../.claude/rules/document-intake.md) said `DeclarationGate` was "merged but not mounted: **nothing in the app imports the component**" while it was imported and rendered in **two** live flows — [Calculator.tsx:517](../components/Calculator.tsx) (behind `PAPER_POST_FLOW_ENABLED`, set in staging *and* production since 24 Jul 2026) and [CisUploadForm.tsx:227](../components/cis-documents/CisUploadForm.tsx) — so `return_declarations` was filling with real records the docs said could not exist. Wrong in this direction is the dangerous one: it tells a reader that a compliance gate Aaron **required** has no evidence behind it, and it invites "wiring it up" work that would double-mount a gate whose whole contract is that `prepare_return` is reachable only through its `onConfirmed`. It also flatly contradicted a load-bearing comment in [PrepareReturnForm.tsx](../components/file-help/PrepareReturnForm.tsx) — two statements that cannot both be true, with nothing to force the issue. Grep for `import.*<Component>` before repeating any not-mounted claim; the sibling claims (`CardMandateForm`, the categorise library) were re-checked at the same time and were accurate then. **`CardMandateForm` is now mounted** (12 Aug 2026, `AuthorisationFlow`) — it took one day for that entry to start rotting, which is the point.

- **Running `next lint`** — it was removed in Next 16, so it no longer runs the linter. Use `npm run lint` (Biome — `biome check .`; ESLint was replaced by Biome in #105) instead.

- **Running `wrangler secret put` without an interactive terminal** — with no TTY it reads the value from **stdin**, so through a non-interactive shell (a coding agent's bash tool, a `!`-prefixed command, CI without a pipe) it happily uploads an **empty string** and still prints `✨ Success! Uploaded secret`. `wrangler secret list` then shows the name, and `wrangler versions view` shows the binding — so everything *looks* configured while the value is `""`. Code that treats empty as unset (`readEnv`, which requires `length > 0`) takes its unconfigured branch, and you debug a phantom "secret not visible to the Worker" (this is how staging's `/api/twilio/incoming` sat on 503 while production returned 403 on the same commit). Run it in a **real terminal**, or pipe the value (`wrangler secret put NAME --env preview < value.txt`). Distinguishing symptom: an *empty* token yields the unconfigured response (503), a *wrong* one yields the auth failure (403) — so 503-after-setting means empty, not missing.

- **Reading a Worker's HTTP status seconds after `wrangler secret put`** — each put publishes a **new version**, and it takes ~a minute to propagate across colos, so probes flap between the old and new version (staging returned an alternating 403/503 across ten identical requests, which reads as a code bug and isn't one). `wrangler deployments list` showing one version at 100% does **not** mean the edge has caught up. Wait ~60–90s, then probe repeatedly and require a *consistent* result before concluding anything.

- **Believing a relative-URL browser probe without reading which host answered** — the console snippet for [scripts/probe-anthropic-key.mjs](../scripts/probe-anthropic-key.mjs) fetches `/api/admin/...`, so it probes **whichever origin the tab is on**, and a signed-in staging tab is the likeliest one to have open. Run from `staging.quibo.co.uk/admin` it returns a perfectly healthy `404 not_found` — the exact success signal — about the **staging** secret. `ANTHROPIC_API_KEY` is per-environment, so that transfers *nothing* to production, which is the only environment the check exists for. This is not hypothetical: on 18 Aug 2026 the launch-week go/no-go was reported settled on a staging 404 while quibo-live stayed unproven, and nothing in the output contradicted it. (Production was then proven separately the same day, from a `quibo.co.uk` tab — so the *outcome* was fine; the *method* silently wasn't, and that is what this entry is about.) The snippet now returns `host` alongside `status` — **require it to read the environment you actually care about**. The script itself is immune (absolute URL from `--base-url`, and it prints the host it probed); only the paste-into-console shortcut carries this trap, and the shortcut is the one people use.

- **Debugging a `useContext` null in the component tests without first checking for a leftover worktree** — `vitest.config.ts` sets `include: ["**/*.test.{ts,tsx}"]`, and Vite's glob **descends into dot-directories**, so every throwaway checkout under `.claude/worktrees/` contributed a *second copy* of the whole suite. Those copies have no `node_modules` of their own, so React resolved to null and 72 tests failed with `TypeError: Cannot read properties of null (reading 'useContext')` in `AutoRefresh`/`ChatThread`/`CommandPalette` — pointing at the component code, which was fine. CI never sees it (fresh checkout, no worktrees), so it reads as "green on CI, broken on my machine", and it **blocks the no-green-no-commit rule** precisely while you have a worktree open to commit *from*. `tsc` skips dot-directories from wildcard `include` on its own (0 of 3479 files) and `biome.json` lists `!.claude`, so Vitest was the only tool missing the exclusion — it now excludes `**/.claude/worktrees/**`, and `.gitignore` keeps the directory out of `git status` too. If you ever re-set `exclude`, **spread `configDefaults.exclude`**: assigning it replaces Vitest's defaults, silently re-enabling `**/node_modules/**`.

- **Quoting CLAUDE.md's own Project Overview as the calculator's current shape** — the 2–3 Sep 2026 one-question redesign changed the input step, and **four documents lagged it in the same direction**, this file's parent among them. The overview said a subbie "enters one figure (total paid before deductions)" while the field is [`monthlyPay`](../components/calculator/steps/InputStep.tsx) — labelled *"What's your average monthly pay?"*, hinted *"What actually lands in your bank, after CIS comes off"*. **Monthly, and net of CIS.** `annualGrossFromMonthlyNet` applies `× 12 ÷ MONTHLY_GROSS_UP_FACTOR` (= `1/(1−DEFAULT_CIS_RATE)`) exactly once, in `estimateFrom`. Built on the stale line, [docs/document-intake-test-plan.md](document-intake-test-plan.md) told a tester to type the annual gross `42000` into it — which grosses to **£630,000**, roughly 15× too big, crosses the £90k `VAT_REGISTRATION_THRESHOLD`, and diverts the journey to `VatGateStep` ("This one needs a human") where **no lead is captured and no result is ever shown**. The failure therefore presents as a broken calculator rather than a wrong input, and the tester would have debugged the product. Caught only because Gabriel asked whether the figure was monthly, on 9 Sep 2026, before the walk was run. Two related halves of the same redesign were stale alongside it: the five optional figures (CIS deducted, materials, yearly expenses, assets bought, assets sold) now render **only** behind `showAdvanced`, which nothing sets except ResultStep's *"Edit my numbers"*, so a test plan that says "fill in expenses on the input step" is unfollowable; and the tax-year selector and region question were both removed, so `TAX_YEAR_OPTIONS` is now an API/session validator rather than anything a customer picks from. Note the quieter sibling trap this also protects against: a **gross** monthly figure (what was invoiced, not what landed) is grossed up a second time — about 25% too big, entirely plausible, and it errors nowhere. **Before quoting any calculator copy or field name, open `InputStep.tsx` and read the label and the hint.** CLAUDE.md's overview and its `TAX_YEAR_OPTIONS` line were corrected on 9 Sep 2026; `.claude/rules/filing.md`, `.claude/rules/recompute.md` and the comment in `config/tax-rates.ts` still describe the removed selector and are the next to fix.

- **Running `npm run read:signup-batch` and reading zero new rows as a broken script or a dead campaign** — Stage 1 (14 Sep 2026) deleted `DoneStep` and the rest of the calculator's ending, and that component was the ONLY producer of `account_prompt_shown` / `account_prompt_clicked` ([lib/analytics/track.ts](../lib/analytics/track.ts) still declares both event names, unfired, precisely so a later stage can re-instrument the equivalent screen without inventing a new signal). `lib/analytics/signup-batch.ts` and `scripts/read-signup-batch.mts` both document this pair as the surviving signup-gate intent signal, so the script will print `account_prompt_shown : 0` / `account_prompt_clicked : 0` for every batch from now until Stage 2 ships a replacement screen — that is the instrumentation gap working as designed, not a query bug, a deliverability regression, or evidence the campaign stopped. [docs/signup-gate-position.md](signup-gate-position.md) and the script's own header comment previously said these events "fired from `Calculator.tsx`" — true when the done screen still drew the CTA, false today. Both were corrected on 14 Sep 2026 to say there is currently no producer. **Do instead:** before treating an empty `read:signup-batch` read as a signal about anything, check whether the producing screen still exists.

- **Deleting `deriveSa103sValues` (config/hmrc-boxes.ts) because a grep for unused exports flags it** — Stage 1 (14 Sep 2026) deleted its only production caller (`HmrcBoxGuide.tsx`) without deleting the function, which carries its own `⛔ ORPHANED, NOT DEAD` comment explaining why: it derives SA103S box values straight from a `RefundEstimate` with no PII, which is very likely what a later stage's watermarked-return preview will need, and it sits in the same regulated-adjacent file the traps elsewhere in `config/hmrc-boxes.ts` exist to protect. No task in this stage owned a decision to remove or repurpose it, so it was left as a flagged follow-up with a test as its only caller rather than deleted or given a new caller unasked. ⚠️ **`furthestPosition` (lib/journey/stations.ts) was named in this entry alongside it and is no longer orphaned.** It was orphaned only between two PRs on the same day: Stage 1 deleted `JourneyRailClient`'s artefact fetch, and PR #557 then gave the function three production callers — the CIS, bank and questions station pages each combine the station they are with the position their artefacts imply, which is exactly the later-of-two-positions job it was written for. Its orphan comment came off in the Stage 1 merge. That is the general shape of the risk: an orphan claim is the one kind of trap a parallel PR can falsify by giving the function work, and it falsifies in the direction that invites deleting live code or leaving a stale warning standing. **Do instead:** read the comment above the export before deleting it, and grep for callers before repeating an orphan claim — an "ORPHANED, NOT DEAD" marker is a deliberate decision at the time it was written, not a standing fact.

- **Assuming the calculator's `canLeave` veto was the product's only unsaved-PII navigation warning** — the task-10 brief that shipped alongside this entry predicted exactly that, and it is wrong: [components/file-help/PrepareReturnForm.tsx](../components/file-help/PrepareReturnForm.tsx) carries its own independent `beforeunload` listener (added separately from the calculator's `canLeave`/popstate veto, which only ever covered in-app Back), gated on the form's own `isDirty` state, and it fires regardless of which parent mounts the form — so a subbie who reloads, closes the tab, or types a new URL while the dashboard's `PreparedReturnFlow` holds a half-typed SA100 still gets the browser's native "leave site?" prompt. What genuinely has no guard is narrower: `PrepareReturnForm` also reports its dirty state upward via an optional `onDirtyChange` prop, which existed so a parent could veto an in-app Back click on the form's own "Back" button (`onClick={onBack}`) — and `PreparedReturnFlow.tsx`, now the form's only production mounter (the calculator stopped rendering it when Stage 1 ended at capture), never passes that prop. So `onDirtyChange` is live code with no consumer, and clicking the in-app Back button on the dashboard's prepare-return screen discards a typed UTR, National Insurance number and date of birth with no prompt at all — a real, narrow gap, pre-existing on the dashboard path and made permanent (rather than merely latent) now that the calculator's veto-carrying mount is gone. **Do instead:** before claiming a warning "no longer exists anywhere", grep for `beforeunload` as well as whatever in-app veto prompted the claim — they can fail independently.

- **Copy that instructs the reader to do something the screen gives them no way to do** — five instances shipped this way in one day (15 Sep 2026) before being caught, all the same shape: a sentence asserts or instructs, and the state that produces it makes the sentence false or unactionable. The VAT gate said "get in touch" and rendered no link, on a screen while `/contact` had a working form all along (#564). The returning-subbie screen said "we have sent your link to the mobile we have on file" on the one branch of `sendReturnLink` that sends nothing (#565). Every expired-link screen said "ask Quibo for a fresh one" with nothing to press, and dated the link at "a few days" when the TTL has been 90 days (`UPLOAD_TOKEN_TTL_DAYS`, `config/uploads.ts`) since 28 Aug (#566). The MFA challenge told a locked-out customer to get in touch with no link anywhere in the file (#567). **Do instead:** for every sentence that instructs or asserts, name the exact state that produces it and check the sentence is true and actionable in ALL of them, not just the one you had in mind while writing it.

- **A test whose NAME carries the requirement and whose BODY does not** — this shape passed review seven times on one plan (Stage 3, 15 Sep 2026) before mutation testing caught it: the test's title states the constraint, but the assertions inside it hold under the wrong implementation too. Instances: an MFA test asserted the words "get in touch" appeared while nothing on the page was clickable; an idempotency test compared two timestamps written in the same millisecond, so it passed against an unconditional overwrite 1999 times in 2000; an "earliest stamp" test used a fixture where the correct rule and the wrong rule gave the same answer; a redirector test asserted where it redirected but never asserted the constraint the task existed to enforce; a review-step test named for a Next button's destination never checked its `href`; a guard tested falsiness where it needed `=== undefined`, which every other test in its own block happened to pass under regardless; and a loop test written into Task 8's own brief FAILS against a correct implementation. **Do instead:** for each load-bearing assertion, construct the plausible wrong implementation in your head and confirm the test would fail against it before trusting it passes against the right one — report mutation results, not a reading of the test file.

- **Renaming an identifier to match this repo's British prose** (superseded — kept for history only) — the repo rule used to say British "everywhere we author prose or names", which generated a standing task to rename three correct `normalize*` helpers backwards. Code spelling is American in every repo and a local rule cannot override it, so a British identifier is the bug and the American one is never "inconsistent with our style". Resolved by tightening the Naming section in CLAUDE.md; `normalize*` was left alone.

## 28 Sep 2026: Questions cost-group navigation

Gabriel reported that the Questions summary rail's cost-group items did not scroll to their sections. The items were buttons whose only navigation was a React click handler. On the shared `127.0.0.1` preview, hydration did not complete because Next blocked its dev WebSocket (diagnosed in the entry below), so a click left focus on the rail and moved the page only enough to bring the button into view. The fix made each item a fragment link, retained the hydrated filter-clearing behavior, scrolled the group container itself, and focused its trigger without a second browser scroll. A browser check confirmed both a filtered destination with JavaScript and a native jump with JavaScript disabled.

## 28 Sep 2026: Questions preview controls inert on 127.0.0.1

Gabriel reported that no cost-group card or merchant row could collapse or expand in the shared Questions preview. Browser checks showed the shadcn/Base UI Collapsible controls worked on `localhost:3027` but stayed unchanged on `127.0.0.1:3027`. The Next dev server log identified the cause: it blocked `/_next/hmr` from the latter hostname because that hostname was absent from `allowedDevOrigins`. The HTML and scripts still returned 200, which made a status-only check misleading. Adding the exact loopback hostname to `next.config.ts` restored hydration; browser checks then toggled category and merchant controls on both hosts without changing the component code.

## 28 Sep 2026: Questions confirmation available before answers were complete

Gabriel pointed out that the review rail's "Confirm answers" button was active even while the case needed more information. The component had counts for unanswered cost-group cards and separate runner questions, but only showed those counts after a click. That click refreshed the page and could move focus to a missing card; it did not confirm an incomplete claim, yet its enabled state promised that it could. The review button now disables while either count is above zero and displays the missing counts immediately. The separate non-review question flow keeps its own confirm-and-focus behavior.

## 28 Sep 2026: Cost-group info button did not open on click

Gabriel reported that the "What counts as Materials?" icon did not open its guidance. The page used the shadcn/Base UI Tooltip and had a comment claiming it opened on tap. A live browser showed the opposite: the popup opened on hover and keyboard focus, but not on click. Base UI documents tooltips as visual hover/focus labels and recommends a Popover for an info button that must work on touch. The group header now uses the existing shadcn Popover with hover support; a click and Enter open it, Escape closes it, and none of those interactions collapse the cost group.

## 28 Sep 2026: Questions work-cost breakdown looked cramped and hid small slices

Gabriel called out the 12px segmented strip in the Questions summary rail as unprofessional and requested a Recharts stacked bar that could also inform a near-term dashboard. The strip made each slice a popover button; the £136.80 personal or left-out amount occupied less than 1% of the width, leaving about a 2px target. At that point, the rail used the existing shadcn Recharts wrapper for a taller horizontal stack with theme colors and a sterling tooltip that showed all three amounts. The three labeled rows stayed visible and opened the detailed popovers by mouse, touch, or keyboard. The chart had a text alternative containing every category and amount, so the narrow slice did not carry information by color or hit area alone. Desktop and phone browser checks confirmed the proportions and no horizontal overflow. The later correction below removed the chart.

## 28 Sep 2026: Questions chart duplicated the breakdown rows

After reviewing the live page, Gabriel asked to remove the Recharts stack altogether. The three labeled rows underneath already showed each amount and opened the merchant-level breakdown, so the chart repeated the same information and crowded the rail. `ReviewSummaryRail` now renders just the heading, total found, and the three currency-labeled popover rows. Recharts remains in the project for other dashboard charts; this decision concerns the Questions rail.

## 28 Sep 2026: Phone amount input focus ring was clipped

Gabriel reported that the outer focus ring on the phone work-amount input was partly hidden on its left edge. A live browser inspection showed the input and its compact `ExpenseCardView` both started at x=50 on a 390px viewport. The shared shadcn `Card` has `overflow-hidden`, so it clipped the ring at that exact edge. The compact card now uses `overflow-visible`; the outer cost-group card still has `overflow-hidden`, but begins 26px farther left, leaving room for the ring. Browser checks at 390px and 1440px confirmed the focused input and the layout geometry.

## 28 Sep 2026: Questions headers toggled from any point on the row

Gabriel asked for a dedicated toggle button on both cost-group and merchant headers. Both headers had rendered their labels, badges and amounts inside a full-width `CollapsibleTrigger`, so hovering the entire row suggested it was an action and clicking any text opened or closed the section. Each now uses the existing shadcn pattern of `CollapsibleTrigger` rendered as an icon `Button`, with a separate static header. Gabriel also asked for more horizontal inner padding on the card headers, so the category and merchant headers were inset. A browser check at 390px and 1440px verified that title clicks leave disclosure state unchanged, each chevron toggles twice, and no horizontal overflow appears.

## 29 Sep 2026: Merchant header and answer area had different insets

Gabriel noticed that the merchant header looked misaligned with the content immediately below it. The preceding change had increased the review-mode header to `px-4` while leaving its answer wrapper at `px-3`, a 4px offset on each side. The answer wrapper now uses `px-4` too. The surrounding cost-group card keeps its matching `px-3` header and content insets.

## 29 Sep 2026: Merchant payment toggle was unclear beside the name

Gabriel pointed out that the icon-only chevron next to a merchant's name did not explain its purpose. In the review layout, work-use and category answers stay visible; the chevron opened only the payment list. The trigger now sits below the answer controls as a labeled shadcn button, such as "View 1 payment from TRAVIS PERKINS", and changes to "Hide" when open. The merchant header stays static. The "Go to next unsorted" action focuses that header rather than the payment button, so it still lands at the start of the merchant card. The older category-at-a-time layout retains its header disclosure because it opens the whole merchant card there.

## 29 Sep 2026: Questions cards had inconsistent elevations

Gabriel noticed that the Questions cards did not have matching shadows, including the right sidebar and "Anything else?". The cost groups and summary used `shadow-sm`, but the sidebar navigation, search/filter surface, and "Anything else?" did not. The review page now applies the same small shadow to every top-level card surface, including optional empty and excluded states. "Anything else?" also replaces shadcn Card's default ring with the same border used by the other surfaces. A browser check at phone and desktop widths confirmed the same computed Tailwind shadow token and 1px border across the visible top-level cards, with no horizontal overflow. Nested merchant rows remain flat within their parent group.

## 29 Sep 2026: Merchant payment divider had excess spacing

Gabriel pointed out that the expanded merchant payment list sat too far below its toggle button and divider. The shadcn `CollapsibleContent` added `pt-4` even though the payment controls inside it already supplied their own top spacing. Removing that panel padding keeps the divider and the list closer without changing the disclosure behavior.

## 28 Sep 2026: Food guidance appeared twice in Questions

Gabriel pointed out that the highlighted paragraph above Food's payments duplicated the guidance in the group's info popover. The paragraph combined the same qualification sentence with "Select each eligible payment", while the popover already answered what counts as Food. The duplicate paragraph and its now-unused instruction were removed; the popover remains reachable by click and keyboard. A browser check confirmed the paragraph is absent and the popover still shows the qualification guidance.

## 28 Sep 2026: Cost-group badge sat too high beside its text

Gabriel pointed out that the leading status badge in the Questions cost-group navigation was top-aligned beside a two-line label and amount. The rail's link used `items-start`, so the badge sat near the first line rather than the text block's center. Changing the link to `items-center` aligns each badge with both lines; the live desktop preview showed the corrected alignment.

## 28 Sep 2026: Generic merchant decisions used the wrong labels and count

Gabriel clarified that the approved HTML uses "All work", "Some work", and "All personal" for a generic merchant decision, with fewer options for some specialised categories by design. The app's generic materials, clothing, and other-cost controls still used "All for work", "Some for work", "None for work", and a fourth "Not sure" option. The generic lists now match the three HTML choices while preserving their stored `all`/`some`/`none` values and the existing amount calculation. Phone, travel, van, and accountant controls keep their separate category-specific questions. A mobile browser check confirmed the clothing choices fit on one row and have the three approved labels.

## 28 Sep 2026: Specialised Questions cards still offered Not sure yet

Gabriel then asked to remove the exact "Not sure yet" choice. It remained in the accountancy-service, overnight-work, and phone-use option lists, even after the generic merchant choices were aligned with the approved HTML. Those three choices were removed while keeping their distinct questions and answer values. The vehicle-arrangement fallback, "Another arrangement / not sure", has separate wording and remains available. A focused test now checks the option lists so the removed choice does not return.

## 28 Sep 2026: Merchant disclosure hid the answer controls

Gabriel pointed out that the approved HTML lets a customer answer a merchant's work-use question, set its share and choose its category without opening the merchant. Opening reveals only the individual payments. The app's `MerchantSection` instead wrapped the entire `ExpenseCardView` in `CollapsibleContent`, so closing a merchant also hid every answer control; proposed merchants lacked a visible category picker. The review row now keeps the controls mounted, adds a shadcn category picker for the five compatible standard cost groups, and uses the merchant's disclosure for payment details only. A category chosen before the work decision is saved with that decision; changing the category of an answered merchant updates its existing confirmation answer. Phone, van and per-payment trip decisions cannot yet be reclassified with this picker: carrying their answer into a generic category could claim the wrong amount. Component tests cover the safe payloads, including a partial amount, and a mobile browser check covers the disclosure, picker and overflow.

## 29 Sep 2026: Questions cards should be flat

Gabriel asked to remove card elevation after reviewing the previously unified `shadow-sm` treatment. The review page now uses borders without shadows on the search panel, cost groups, summary, category navigation, "Anything else?", empty state and excluded section. The shadcn "Anything else?" Card keeps its explicit border and `ring-0` so it remains visually consistent. This supersedes the earlier equal-shadow decision above.

## 29 Sep 2026: Currency disappeared from filled Questions inputs

Gabriel pointed out that the phone work-amount input showed `£` only as placeholder text. Entering `319.20` removed the currency cue. The Questions money fields now use a shared `CurrencyInput` built from shadcn's `InputGroup`: a visible pound sign stays beside the editable numeric value in merchant cards, added costs, and follow-up questions. Mileage, hours, counts, and percentages remain unit-specific inputs. A live browser check confirmed the pound sign persists after typing in the phone and added-cost fields at desktop and mobile widths without horizontal overflow.

## 29 Sep 2026: Excluded-cost disclosure looked like a static heading

Gabriel could not tell that "Not counted as expenses" was expandable because the heading text itself was the only trigger and had no disclosure icon. The review page now shows a separate shadcn icon button with a rotating chevron beside a static heading. The button has an accessible name and `aria-expanded`; a component test confirms that the heading does not toggle the section and the button opens and closes it.

## 29 Sep 2026: Excluded expenses did not share the merchant payment layout

Gabriel asked for the "Not counted as expenses" section to show the same merchant and category structure as the rest of Questions, with a labeled control to reveal each merchant's payments. It previously rendered every excluded card directly inside one disclosure, leaving no category grouping or merchant-level payment view. The review page now groups excluded cards by review category, renders each merchant with the existing compact card, and uses its labeled payment disclosure. The optional `?excluded=1` development preview includes a tax payment and parking fine to inspect the section without changing the default specimen. Component and browser checks cover the nested structure, payment visibility, and mobile overflow.

## 29 Sep 2026: All personal was mistaken for an AI exclusion

Gabriel clarified that choosing "All personal" must leave a merchant in its original cost group, marked as not counted. The previous section routing used `status === "excluded"`, which combines customer declines with AI-origin exclusions and moved the merchant away from its reversible choice. The review now separates those reasons: customer declines stay in their category with an "All personal · not counted" badge, while AI-left-out merchants appear under reason groups in "Not counted as expenses". The optional `?excluded=1` preview now also shows Tesco, Greggs, and Subway as AI-left-out food and shopping examples with their individual statement payments. The default preview is unchanged. Tests cover routing, the badge, and the fixture; browser checks cover the choice and mobile layout.

## 29 Sep 2026: Phone bills offered per-payment categories

Gabriel noticed that expanding a Phone & Internet merchant exposed a category selector on every payment. The Questions review mounted the generic transaction ledger because `phone_and_internet` was missing from the accepted-payment exclusion list. The phone payment disclosure now uses inclusion checkboxes: the customer can leave a personal bill out while the merchant retains its single category and work-use percentage. The compact-card test checks that no payment category selector appears.

## 29 Sep 2026: Partial-work merchant offered an unnecessary amount input

Gabriel reproduced a merchant set to Some work at 50%, then unticked some of its payments. The card's counted total followed the selected payments, but the linked amount input kept its original figure because its local text was seeded from the full merchant total once. After checking the approved HTML, Gabriel clarified that the review should ask only for a percentage. Compact Questions cards now show the merchant percentage and a read-only counted summary based on selected payments, using the claim path's per-payment penny rounding. The legacy noncompact control still accepts an amount and converts an edited selected amount back to the original merchant base before saving. Tests cover the percentage-only review, selection changes, an empty selection, and equal-total selections with different rounding; the live browser check covers a generic merchant and Phone & Internet.

## 29 Sep 2026: All personal payment rows had different cell content

Gabriel noticed that choosing All personal made each payment's description cell grow a category label, provenance line and repeated instruction to return to the merchant question. The merchant review uses the detailed `TransactionLedger` as its fallback when the claim path refuses individual edits, while the selectable path uses the simpler payment table. The compact merchant table now shows only the statement narrative in that cell for a whole-merchant decision. Every payment still has a checkbox, unchecked and disabled for All personal; a counted whole-merchant decision shows a checked disabled box. The detailed ledger outside the Questions merchant table retains its explanatory metadata. A component regression test and live preview check cover the read-only merchant table.

## 29 Sep 2026: All work still showed the partial-work percentage

Gabriel pointed out that selecting All work should remove the percentage input. A merchant previously saved as Some work still displayed it because `visibleCardFields` retains a stored money field under `equalsIfAnswered`: the corrected full amount must remain answerable when the server validates the save. The compact Questions card now hides that field's row once All work is selected, while still posting the full amount and retaining it for server read-back. A regression test covers both the immediate change and the saved full-work state.

## 29 Sep 2026: Merchant category dropdown omitted review groups

Gabriel asked to select every available category and keep Food separate from Travel as in the approved HTML. The merchant dropdown listed only five generic tax categories, while the review page had nine cost groups. It now draws from the review groups. Food and Travel retain separate on-screen identities in the saved confirmation while sharing the signed-off tax category; Use of home remains outside transaction routing because it uses declared hours. Category changes now preserve or re-ask the relevant work percentage and payment ticks. Moving into Food or Travel clears old bulk selections and keeps the card outstanding until the customer confirms its individual payments, including when switching between those two groups. Focused component, domain and route tests and a live browser check cover the menu, Food movement and payment selection.

## 29 Sep 2026: Accountancy radio choices appeared out of sequence

Gabriel asked for the work-use choices to read left to right as All work, Some work, All personal. The generic and phone cards already did; accountancy retained All work, All personal, Some work because its distinct stored values had been listed in that order. The accountancy options now follow the same visible sequence without changing their stored meanings. A rendered-card test checks the radio order.

## 29 Sep 2026: Accountancy still asked for an exact fee amount

Gabriel pointed out that choosing Some work for an accountant still revealed a pound input. The accountancy field had no linked merchant total, so the compact Questions review could not use the percentage-only control already used for other partial-work merchants. The compact card now links that field to the merchant total and asks for one percentage; it converts the result to the existing saved work amount. The card test checks that no currency input appears and that 50% of a £600 fee saves £300; a live browser check confirmed 50% of the preview's £540 fee displays £270 with no page errors.
For a previously saved amount such as £200 of £600, the display percentage rounds to 33.33%. The read-only summary retains the saved £200 until the customer edits the percentage, avoiding a misleading £199.98 read-back.

## 29 Sep 2026: Empty merchant answer column narrowed the category selector

Gabriel noticed that Food merchants with payment-by-payment answers displayed an empty left column while the Category selector remained confined to a narrow right column. The compact merchant card now uses the two-column layout only when answer fields are present. With none, the empty container is omitted and Category fills the available width. A live desktop preview confirmed the dropdown matched its wrapper width, with no empty sibling; focused component tests, typecheck and lint passed.

## 30 Sep 2026: Excluded-payment summary passed synthetic-claim tests but overstated real rescues

The final branch review found that a corrected AI-excluded merchant in an ordinary category still claimed its whole total even when a payment was left out. A category change to Phone also showed the whole merchant as put back before its work-use question was answered. The earlier summary tests assembled `ConfirmedClaim` objects directly, so they never exercised `applyAnswers`. The rescue path now reads per-payment decisions for ordinary and unknown merchants; the summary keeps merchants with outstanding category questions left out. Integration tests pass real proposals, answers and dispositions through `applyAnswers` before checking the visible totals. The same review caught a Van-only group hidden by the page filter, navigation that could not reach an unanswered excluded merchant, and unsupported £0 CIS figures when every file failed; those display paths now have focused tests.

## 30 Sep 2026: Untick all hid the merchant's work and category choices

Gabriel found that unticking every payment in a merchant card replaced its editable work-use and category controls with copy saying the expense was included through mileage or home working. The bulk payment action wrote `category: null` dispositions for each line but left the merchant's accepted work answer in place. With no surviving claim and a non-null merchant category, the form classified it as `claimed_elsewhere`, which removes those controls. The Questions card now saves the merchant's own All personal answer when `Untick all` is used or the final individual payment is unticked. A partly selected merchant still uses per-payment dispositions. Preview and component tests cover the controls, totals, and reversing the choice; a live browser check confirmed all three choices and the category selector remain available without the duplicate-claim copy.

## 30 Sep 2026: Questions repeated the van finance question

Gabriel noticed that Questions asked how a vehicle was paid for after the earlier van setup step had already asked whether the van was on finance. The setup saves `van_details`, whereas the expense card suppressed its payment-arrangement field only when a `vehicle_finance_type` answer existed. That latter answer is requested by `buildQuestions` for certain car purchases, not vans, so van cards offered a redundant and potentially inconsistent second answer. The card now reserves the arrangement field for cars; the van's work-use field remains. A regression test covers unknown vehicles, vans, unanswered cars, and answered cars.

## 30 Sep 2026: Cash withdrawals had no category control on their card

Gabriel asked to assign cash withdrawals to a category from the Questions card. The app previously sent the whole `cash_withdrawal` question to the runner below the cards because the answer also needs the amount actually spent for work; the card displayed only a pointer to that lower question. The card now shows the same category choices and a work-spend amount when a business category is selected, saving both as one `cash_withdrawal` answer. "Not for the business" saves zero. A saved answer is prefilled for correction, and the card's question id removes the duplicate from the runner's remainder. A vehicle-roster gate could still put a misleading "question below" pointer above the usable cash control, so that pointer is suppressed while the cash question is delayed. Focused component and review-surface tests cover those paths; the live excluded-data preview confirmed the £30 counted update, no browser errors, and no mobile overflow.

## 1 Oct 2026: CIS review fields displayed pence as pounds

Gabriel spotted raw values of `4200000` and `840000` in the CIS gross and deducted inputs while the checked totals below correctly read £42,000.00 and £8,400.00. The client had seeded the inputs directly from pence and sent `Number(input)` back to the pence API, so a correction entered in pounds would also have been saved at one hundredth of its intended value. The three CIS money fields now display sterling with a pound prefix, accept exact two-decimal pound amounts, and convert edits back to integer pence. Component tests cover initial values, penny-accurate saves, and refusal of negative or sub-penny input; a browser check on the affected local journey showed `42,000.00`, `8,400.00`, and `0.00` in the fields.

## 1 Oct 2026: Van merchant cards had no category correction

Gabriel noticed that the new bordered merchant cards inside Van costs still lacked the Category selector available in other cost groups. `ExpenseCardView` only enabled that control when the whole `ExpenseCard` held one merchant, while the vehicle card aggregates all motor merchants. The Van costs review now keeps a separate category draft and selector for each merchant, saves the chosen category on that merchant's existing confirmation, and keeps the Van/Other choices and individual payment selection. A deeper check found that a manually selected van payment also retained its old `motor_and_fuel` disposition when the merchant moved to Materials. The claim and ledger now rebase selected payments that still carry the proposed merchant category, while preserving unticked payments and payments explicitly assigned to a different category. Tests cover fresh and previously saved corrections, moving a confirmed merchant to Phone with its required work-use share, reverting to Van costs, manually selecting one merchant's payment, and the claim and ledger after a correction. A browser check on the affected local journey showed a Category selector in each of the three merchant cards.

## 1 Oct 2026: Van merchant cards still shared one payment disclosure

Gabriel found that the new Van merchant cards still relied on the aggregate vehicle card's “View 25 payments” control. Opening it expanded every merchant's payments at once, and the card headers showed found amounts without each merchant's counted amount. The repeated Van/Other instruction also crowded every card; the payment table instruction appeared only where the merchant had an editable payment selection component. The review now gives each merchant its own payment disclosure, shows the table instruction for both selectable and read-only payment tables, and uses the ordinary merchant amount layout with each merchant's confirmed claim. The existing effective-category form builder already moves a corrected merchant out of Van costs and builds its new category card; a regression test now checks that route in both directions. A live browser check confirmed separate Shell, BP and Halfords disclosures and one table instruction in each.

## 1 Oct 2026: Van payment disclosure divider touched its button

Gabriel pointed out that opening a Van merchant's payment list put the panel's top border directly against the “Hide payments” button. The panel had padding below its border but no outside gap, so the measured gap was zero. An 8px top margin on the panel separates the button and divider without changing the payment controls.

## 2 Oct 2026: No-van users lacked the merchant review, and disabled labels looked active

Gabriel found that answering no van changed the vehicle card title to “Vehicle costs”, so the Van costs merchant renderer's title check failed. The card showed one combined payment list, with no merchant categories. The compact vehicle card now uses the same merchant sections for every vehicle answer. When an earlier no-van or mileage answer blocks running costs, Van/Other is disabled and a callout explains the reason; the category picker remains available for an explicit correction to another cost group. The claim engine still excludes motor costs under the no-vehicle and mileage guards. Gabriel also pointed out that disabling the shadcn/Base UI radio group left its adjacent option labels dark, then provided the shadcn disabled-option example. The controls now use `Field` with `data-disabled`, `RadioGroupItem disabled`, and `FieldLabel`, so the label follows the shared disabled styling.

## 2 Oct 2026: Local admin sign-in switched hosts after callback

Gabriel opened the admin dashboard on `127.0.0.1:3001` and received a magic link pointing its callback at that host, but sign-in returned to the login page. The dev log showed a successful callback redirect toward `/admin`, immediately followed by `/admin` redirecting to `/login`. A local route probe confirmed why: Next exposed `localhost:3001` in `request.url` even for a request sent to `127.0.0.1:3001`, and the callback built an absolute redirect from that value. The new session cookie belonged to `127.0.0.1`, so the browser did not send it to `localhost`. Relative `Location` headers preserve the browser's host and still carry cookies on the redirect response; the callback and sign-out routes now use them. A second click on the original email link reached Supabase's expired-link response because the link had already been consumed.

## 2 Oct 2026: The admin overview buried Leads behind an unclear queue

Gabriel asked to remove the card he called "Needs Review" and put Leads first, because Leads is the dashboard's most important section. The current branch called that top card "Needs action"; Gabriel confirmed it was the one to remove. The overview now starts with the lead trend, total and recent leads, followed by the pipeline and journey funnels. Removing the card also removed its extra lead, failed-payment and message reads from `getOverview()`; the WhatsApp sidebar badge still uses `awaitingReplyCount` independently.
## 2 Oct 2026: AI review columns broke the return page before migration

Gabriel found that the Form step logged `column categorize_proposals.seq does not exist`. The AI review feature branch added a `seq` select to the customer-facing proposal reader, but the shared test database had not received the branch migration. The same schema gap would reject new parse and model-proposal inserts because they carried new metadata columns. The proposal reader now retries its previous column set only for a missing AI review column. Model proposal and parsed-result writers retry without the new metadata only for that schema error; human corrections remain closed because stripping their provenance would lose review evidence. Tests cover both reads and writes against the older schema, and the migration was verified separately on an isolated local Supabase database.

## 2 Oct 2026: Local Form preview failed while public PDF templates were available

Gabriel's token return page showed “We couldn't produce your return just now.” The preview POST returned 500 while the official template files were present and directly served with 200. The OpenNext Cloudflare `ASSETS` binding returned 500 for the template request under `next dev`. The template loader now fetches public files through the local Next server for loopback development requests and retains the deployed `ASSETS` path elsewhere. A direct preview POST for the affected journey produced a PDF, and loader tests cover both paths.

## 2 Oct 2026: Form page hid the route to payment

Gabriel could see the preview PDF and calculation explanation but could not tell where to pay for the completed return. Payment was on the same page, after the declaration and filing-details checks, but the full-height preview and long explanation pushed it far below the visible area. The Form step now presents the offer and a clear same-page action before the preview, moves the required steps ahead of the detailed explanation, and states that a clean PDF downloads automatically after successful payment. The offer uses the stored fee where available and handles pending, paid, unsupported, and no-fee states without promising a charge or download at the wrong time.

## 2 Oct 2026: Supporting expense calculations were hard to scan

Gabriel pointed out that the Allowable expenses card showed each merchant and adjustment as a long bordered sentence. The source, calculation, and amount claimed had no shared alignment, so a user had to read every line to find partial and zero claims. The explanation builder now supplies these as structured fields, and the card uses a shadcn table on desktop with stacked rows on narrow screens. The underlying expense totals and PDF figures are unchanged; focused tests cover the structured values and the table, and the affected live return was inspected at desktop and phone widths.

## 2 Oct 2026: Zero expense claims lacked a reason and a category recap

Gabriel found that the Form explanation showed TRAVELODGE MANCHESTER as £69.00 spent and £0.00 claimed without saying why. A zero can result from several distinct confirmed decisions, so the amount alone cannot justify calling it personal or ineligible. The table now uses confirmed basis and exclusion reasons where available, states when no work payment was selected, groups expenses by their effective category, and shows category subtotals plus the exact pre-rounding total. Box 20's whole-pound amount remains separate.

## 2 Oct 2026: The Form offer duplicated the declaration card

Gabriel asked for the offer and four required confirmations to be one plain card. The earlier offer linked to a separate declaration card and used a payment label even though filing details still had to be entered. The merged card now presents the PDF review link, the four confirmations, and one primary action that remains disabled until all four are checked. Its label names the filing-details step reached after saving the declaration.

## 2 Oct 2026: The SA100 name field repeated the calculator question

Gabriel asked for Full name to carry forward from the calculator. Capture had already saved the answer in `leads.name`, but the filing form always initialized the field to empty. The token Form page now reads that saved name for the resolved case and passes it as an editable default. An absent name leaves the field blank; the stamped preview still contains no identity.

## 2 Oct 2026: Date fields mixed browser controls with the shadcn picker

Gabriel asked for consistent shadcn date pickers after the final trading date used the browser's native date input. The same native control also appeared for trading start and date of birth in the filing and CIS forms, while bank-statement dates already used the shared Calendar and Popover picker. The forms now use one picker with UK display dates, ISO values for existing validators, birth-date and tax-year bounds, and the existing form labels and error wiring.

## 6 Oct 2026: Saved no-van answer looked unsaved after refresh

Gabriel reported that selecting the no-van answer did not save. The live POST returned 201 and the test database held repeated empty `vehicle_roster` answers, but the card rebuilt its radio from per-vehicle answers only. With no vehicle row, that radio rendered unselected on every visit. The vehicle card now seeds its selected choice from the stored empty roster. The same case had a confirmed CIS review whose `turnover_declared` and `cis_materials_declared` submissions had been discarded by the clean-slate question-store migration. Those hidden questions still blocked Form. Reconfirming the already confirmed CIS figures through the existing route restored the two submissions; a fresh browser visit showed the no-van choice selected and Confirm answers opened Form.

## 6 Oct 2026: Questions rendered with six schema errors after a test database cutover

Gabriel reported `leads.declared_monthly_pay` missing on the token Questions page and five further console errors. The shared test project had already applied the `question_submissions` cutover: it removed `live_question_answers`, `transaction_dispositions`, `expense_method_locks`, `vehicles.label`, and the old declared-pay column. The calculator feature worktree still ran the old readers against that new schema, so the page returned 200 while logging six errors and losing question state. Merging the matching submission-store work into the feature worktree removed the errors; a real browser visit and server log check confirmed the page rendered cleanly. The test project's additive `filing_drafts` migration was then applied, and local development switched from process memory to the database for drafts.
## 6 Oct 2026: Local Messages tab could not switch to SMS

Gabriel reported that the WhatsApp/SMS channel picker on a lead profile did not switch. The lead page correctly passed `isSmsConfigured()`, but the local Next dev process does not load Cloudflare bindings from `wrangler.jsonc`; `TWILIO_SMS_FROM` was therefore absent, and `ChannelToggle` disabled SMS before its state handler could run. Both choices are now selectable. When SMS is unconfigured, selecting it shows an explicit notice and does not render a send form; configured environments retain the existing SMS send path. A regression test reproduces the local unconfigured state, selects SMS, and checks the notice.

## 6 Oct 2026: Questions opened before all AI review jobs finished

Gabriel required Questions to remain closed until CIS reading and every active bank/card parsing and sorting job finish. The Questions route explicitly allowed entry during parsing, while the rail advanced on the first proposal. Earlier answers could also obscure a later upload still being processed. The shared completion read now gates routes, navigation, restored browser pages and answer/correction writes. Unknown or omitted merchant assignments become safe exclusions under "Not counting as expenses" and do not hold a finished job open. Regression checks cover pending CIS, another account awaiting sorting, active claims, unreadable state and existing answers. A local browser check confirmed completed review opens Questions and unfinished status on a history restore returns to Review.


## 6 Oct 2026: a displayed phone default did not apply to expenses

The Phone & internet percentage input on Questions was initialized to 50%, but
that local input value never wrote the merchant confirmation or apportionment.
Gabriel pointed out that there is no individual payment selection for phone
bills, so a visible default that counted none of those bills was misleading.

`ExpenseFormPage` now saves the confirmation and 50% share atomically for a new,
unanswered phone merchant. Existing answers, declined merchants, stale-scope
suggestions and user edits are preserved. The save is attempted once per page
mount, uses the existing error handling, and updates the actual claim through
normal server refresh. A failed save never promotes the expense into the total.
The regression test checks the submitted pair and rebuilds the real expense
form: £456 of bills yields £228 counted, then changing to 75% yields £342.

## 6 Oct 2026: Working from home total stayed at zero

The Questions home-working card reused the generic expense status footer. Its bounded hours input updated only its own text state, and the qualifying-month count was asked separately in the runner. The card therefore showed zero despite qualifying hours. The fix propagates numeric drafts immediately, puts hours and months together, and shares the annual calculation with server recompute and the PDF answer record. No full-year month default is introduced. Verified live local inputs with all writes intercepted, plus synthetic preview and clean PDFs: 60 hours/month at £18/month for 10 months yields £180 in the form total, authorization snapshot, SA103S box 20 and extracted calculation record.


### 2026-10-06 — Questions progress counted cards and double-counted questions

The Questions summary described unfinished cards as merchants and received the entire outstanding question set as its count of questions below the cost groups. Vehicle cards aggregate merchants; optional added costs have no merchant; van questions live inside Van costs; CIS review can own questions above the groups. Filters also counted manually added costs and repeated merchants in more than one presentation group.

Progress now counts unique merchant keys, treats saved exclusions as sorted, separates non-merchant questions inside the groups from the actual lower runner, and retains the full outstanding set for progression. Unsaved merchant corrections return to Not sorted; pending or failed saves and unconfirmed CIS figures prevent continuation. Regression tests cover grouped merchants, duplicate keys, optional costs, question locations, unsaved corrections, saved exclusions and the Form transition.

## 6 Oct 2026: Unticked van payments showed a blocking vehicle alert

The van payment table can have excluded status simply because nothing has been selected. `vehicleCardExclusionReason` incorrectly defaulted that state to `claimed_elsewhere`, displaying a prior-vehicle-answer alert and blocking controls after a Yes answer. Removed the requested alert and changed the absent-reason fallback to null. Genuine exclusion reasons still preserve their existing payment restrictions.

## 6 Oct 2026: Working from home removed

Gabriel requested complete removal of this optional feature. Removed its card, hours/month questions, controls, flat-rate configuration, calculation, authorization row, and generated PDF explanations. The active AI taxonomy no longer offers the household category. New answer submissions are rejected; historical answer shapes and proposal IDs remain readable without contributing to new claims. Existing frozen filing records are preserved. This supersedes the earlier home-working card fix.

## 6 October 2026 — paid Form recovery, calculator-flow review

A local implementation review found that the final pages still gated paid downloads on mutable `loadCaseFigure` readiness and displayed recalculated figures after the return had been purchased. Regression fixtures now prove both ownership doors keep the saved refund and download after outstanding, processing or changed-ready live states. Replacement-card setup reads the same authorization, so it remains reachable after later document changes. The current rule lives in `.claude/rules/filing.md`.

The review also identified a duplicate-charge path: an older pending payment could be hidden by a newer saved mandate, and per-payment Stripe idempotency keys did not serialize different cards for the same purchase. The charge helper now atomically reserves the lead's purchase before Stripe, using migration `20261006190000`. Unknown responses retain that reservation. A second review caught the resulting timeout recovery gap; a bounded replay on the same payment/key and validated signed-webhook binding now recover it without releasing the purchase claim. Real in-memory store integration tests cover both a pre-send connection failure and a successful Stripe charge with a lost response. The current rule and 23-hour reconciliation limit live in `.claude/rules/billing.md`. These were branch-review findings, not production incidents; no shared migration or real payment was run.

## 7 Oct 2026: merchant work choices precede the payment disclosure

Gabriel clarified that View payments belongs below “Were these payments for work?” on merchant cards. The earlier Payments-before-Categories change also moved Payments above the work question. The order is now work choices, Payments, then Category, with regression assertions for both relationships.

Gabriel also clarified that “Tick each payment that was wholly for work.” belongs between the expanded payment panel's divider and its table. It now renders inside that panel, below View payments, and stays hidden when the panel is closed. The regression opens Payments and asserts the panel membership and guidance-before-table order.

## 7 Oct 2026: merchant payment counts and spacing

Gabriel requested payment counts under merchant names, matching the muted
merchant counts under category names, then asked to reduce the gap. Ordinary
and van merchant headings now show singular/plural payment counts with a
2px gap. Desktop and mobile browser checks confirm the spacing.

## 7 Oct 2026: Activity date filters must use the shadcn date picker

Gabriel pointed out that From/To filters used native browser date controls despite the app's shadcn component requirement. Replaced `Input type="date"` with the existing shared `DatePicker` (shadcn Button, Popover and Calendar), preserving ISO filter values, inclusive UK dates, date validation and reset. The scoped admin rule now requires the shared date picker and consistent shadcn controls.


## 8 Oct 2026: Questions sidebar must follow scrolling and remain independently scrollable

Gabriel clarified that the summary sidebar should follow the page, display its full height when there is room, and allow its own scrolling when it is taller than the viewport. Removing sticky positioning made it stop following. Restoring sticky alone still failed because the document-check loading shell inherited `overflow-hidden` from Card, making that shell the sticky scrolling ancestor. Removing all height constraints then left no way to scroll the sidebar independently on shorter screens. The shell now uses visible overflow, and the sticky rail has a viewport-based maximum height with automatic vertical scrolling. Browser checks on the supplied Questions page verified the complete sidebar at a tall desktop viewport, a stable 112px sticky top, independent wheel scrolling and access to the bottom at a short desktop viewport, and normal page flow on mobile; the relevant 92 tests passed.

## 8 Oct 2026: Unticked food payments and consistent excluded categories

Gabriel found a mileage explanation above Greggs and Subway despite neither having any work payments selected. `applyAnswers` correctly excluded these unanswered travel merchants at zero, but the card builder interpreted every excluded proposal as a double-claim refusal. The no-selected-payments reason is now shared explicitly and does not produce `claimed_elsewhere`; genuine mileage exclusions retain their existing protection. Food merchants use the same plain “Tick each payment that was wholly for work.” instruction as other selectable merchants, between the divider and the payment table. Accommodation merchants have no such instruction, and the overnight-food alert remains.

The excluded section still grouped merchants by classifier reasons such as “Food and shopping”, unlike the counted section's standard cost categories. It now uses the same category names and order, merging food and accommodation under “Travel, accommodation & food”. Exclusion reasons remain separate evidence. Rescue summaries match merchants rather than category IDs, and category totals include no-stay/no-van payments that have no AI rescue summary. Regression tests reproduced the false mileage message, the shared travel alert, split food/accommodation exclusions, and the mixed-category total before each fix. Browser checks on the supplied Questions page verified the instructions, standard excluded headings, and no horizontal overflow on mobile.

## 8 Oct 2026: Food guidance replaces the separate overnight alert

Gabriel clarified that the overnight-food wording should replace the plain work-payment instruction above each food merchant's table. The category-wide overnight alert is removed. Each food merchant now says “Tick only food expenses that happened while you stayed overnight.” between the divider and the table, while accommodation merchants have no payment instruction. A browser check also found that choosing the combined category overrode the food/hotel presentation with generic travel, hiding food guidance. The combined category now retains those narrative distinctions. Regression tests assert the new placement, the absence of the old instruction and separate alert, and retained food/hotel guidance after that category choice.

## 8 Oct 2026: Payment refused a card that Stripe had already saved

Gabriel's attempt to pay returned `409 card_not_ready` with a generic recording error. A read-only check against the local server's test database and Stripe sandbox found two `mandate_pending` records: the older SetupIntent had succeeded and the newer, unused one still required a payment method. The saved-card guard ran before the charge helper's lazy reconciliation, so even a single completed setup remained blocked; insertion-order selection compounded the failure under concurrent development setup requests.

Authorize and replacement-card retry now carry the exact setup record confirmed by the card form. A shared server resolver checks the record against the verified lead, retrieves the stored SetupIntent, and persists its method only for succeeded setup with matching customer and lead metadata. Client-selected IDs cannot prove ownership or completed authentication. Existing reservations take priority over replacement cards, terminal payment states are never reset, and consent and PDF checks still gate payment. Regression coverage includes the older completed setup, unowned record IDs, incomplete authentication, mismatched Stripe evidence, persistence failures and client selector forwarding.

## 8 Oct 2026: A real browser payment exposed a second PDF preparation failure

Gabriel retried after the card setup fix and still saw the generic recording error. The prior verification stopped at the second-check guard instead of completing payment. A fresh browser run on the supplied token confirmed `409 pdf_unavailable`; diagnostic logging traced it to a 500 from the template asset proxy. Next dev rewrote the request origin to `0.0.0.0:3047`, which the template loader did not recognise as local, even though Next served both official PDF assets successfully.

The loader now maps that wildcard bind address to loopback only in development. Production and nonlocal requests continue to use Cloudflare ASSETS. A regression test reproduced the failed proxy response before the fix, with a separate production guard assertion. The actual browser journey then confirmed all four declarations, saved a Stripe sandbox card, displayed and confirmed the large-expense review prompt, charged the £99 test payment successfully, and downloaded the prepared PDF. The test case is now paid in the sandbox. No production payment was taken.

## 9 October 2026: paid revision Questions selector

The paid edit guard returns a typed `draftId`. The Questions boundary initially read `revisionId`, and two page mocks repeated that wrong shape. Unit page tests passed, but the real type check rejected the boundary. A typed boundary regression using `satisfies RevisionEditResult` failed before the fix and now asserts that the actual draft ID reaches the client context. The full test suite and type check pass with that correction. Read each verification result before committing; a running command is not a passing check.

## 9 October 2026: paid revision final review

The independent review reproduced Next request memoisation hiding a successful purchase insert and payment binding update. A regression now exercises default bootstrap dependencies with the real Supabase client and a simulated render GET cache; explicit signals force fresh verification reads. The same review found that a disabled fieldset blocked paid users from inspecting payment tables. Disabled scopes now surround mutation controls; search, category disclosure and statement navigation remain available. The real paid Questions page confirms payment disclosures are enabled.

Published downloads now use a retained, signed-off template registry independently of current-year creation eligibility. Tests advance the current template year and assert archive ownership, frozen financial boxes and retained asset selection while keeping new calculations closed. Unprovable historical purchases preserve their original download and supply a support contact instead of an unhelpful retry message.

## 9 October 2026: prototype PDF backgrounds omitted during integration

Gabriel noticed that the integrated Gotenberg PDF lost the prototype’s tinted sections. The client already enabled `printBackground` and the template retained print color adjustment, but the production CSS omitted the prototype’s background declarations. Restored the existing warm neutral fill on notices, calculation working blocks and table headings. A raster check failed against the unfilled PDF before the fix and now checks actual cover/appendix pixels, alongside the existing pagination, full-text and official-form comparisons.


## 13 Oct 2026: Document contraction failed in the CLI pipeline

Staging deployment `38434168551` passed verification but failed applying the document contraction with `LOCK TABLE can only be used in transaction blocks`. The prior isolated fixture explicitly began a transaction, hiding the runner difference. This matches the [upstream CLI pipeline regression](https://github.com/supabase/cli/issues/6347). Target inspection confirmed the additive canonical revision triggers applied, while the contraction remained unrecorded and all legacy tables remained intact.

The unapplied contraction now executes its unchanged gates, archive and DDL as one atomic `DO` statement. A separate database cloned from the guarded local fixture schema executes the full migration without a caller `BEGIN`: it reproduced the deployment error before the wrapper and passes afterward. Its database is dropped afterward without disconnecting sessions on the original fixture. Previously applied migrations are unchanged. The scoped trap is in `.claude/rules/migrations.md`.


## 14 Oct 2026: AI testing disclosures used native controls

Gabriel requested the app’s shadcn controls for the AI testing instruction preview. Five native disclosures remained across prompts and run details. Replaced them with the shared Base UI `CollapsibleSection`, retaining closed defaults and mounted evidence while using the existing chevron, keyboard behavior and focus styling. Real Chromium checks covered all five at 320, 768, 1024 and 1440 pixels, including Enter/Space toggling, zero page errors and no horizontal overflow. The scoped trap is in `.claude/rules/design-system.md`.


## 20 October 2026: Returning calculator customers need WhatsApp and honest delivery copy

Gabriel reported that submitting an email with an existing case claimed a message
had been sent, but no message arrived. The branch still called the legacy Twilio
SMS sender; Twilio's suspension was documented in the WhatsApp migration notes.
The HTTP handler also discarded `sent`, while the acknowledgement inferred success
from a non-null phone mask. The earlier non-enumeration rule explicitly accepted
that false claim; Gabriel approved replacing it with an accurate send outcome.

The approved change routes return links through the shared WhatsApp template sender,
retains stored-recipient selection and the independent throttle, masks four digits,
and gives email sign-in instructions in every outcome. The refund-range variable
uses an ASCII hyphen. Seven direct Meta template bodies were inspected and contained
no long dashes. Template creation was blocked by automatic tool approval review,
so external approval, activation and handset delivery remain unverified.

The UI copy points directly to its email sign-in button. Gabriel corrected the
initial navbar instructions because a button already sits immediately below the
sentence; copy should name the action available in that same component.

## 20 October 2026: Stripe payment focus outlines were clipped

Gabriel noticed that the newly themed Stripe inputs had partly hidden active edges. The custom accordion padding was set to zero. Switched the card-only Payment Element to its tabs layout, which removes the redundant Card icon and heading while keeping room for focus rings. Edge checks at desktop and mobile widths verify that the three-pixel ring fits within the iframe and clipping ancestors for card number, expiry, security code and country. The three payment disclosures now appear in one app-owned paragraph, with Stripe’s duplicate card terms disabled through its documented option; card-saving consent, the one-off amount, no-subscription statement and bank descriptor remain visible.

## 20 October 2026: Paid PDF confirmation repeated information

Gabriel requested removing the remaining PDF-download-started message entirely rather than shortening it again. Removed that message and its state. The correction support link now follows the complete online filing section at the bottom of the paid card. Downloads retain their loading and error feedback.


### 21 October 2026: the dashboard reference defines surfaces, not a replacement palette

While applying the AdminCN/Shadcn Studio reference to the admin dashboard, an initial pass introduced cool grey/zinc surface tokens. Gabriel clarified that admin must use Quibo’s existing app theme, then confirmed that tab buttons must retain their theme colours too. The corrected design shares the existing warm canvas across content panels while preserving the distinct sidebar, muted tab bars and active tabs, filled action buttons, status badges, charts and interaction feedback. The reference is for surface hierarchy rather than colour selection. The live rule is in `.claude/rules/design-system.md`.

### 21 October 2026: full-width tables must also remove the card-content inset

Gabriel identified that the Cases table still stopped inside `CardContent`'s `px-(--card-spacing)`, then clarified that the correction applies to all admin data tables. A table at 100% of a padded content box still misses the card edges. The shared admin table now extends through the enclosing card/panel/dialog inset, keeping table-owned footers padded. Redundant clipping wrappers were removed from AI cost and answer tables; the field-review scroller declares its frame so the expansion is applied once. Browser checks compare the table viewport's actual left and right bounds with its enclosing surface. The live rule is in `.claude/rules/admin-dashboard.md`.

### 21 October 2026: screenshot links need visible full paths

The filing-guide handoff embedded two local screenshots from `.superpowers/browser-testing/` and linked them with descriptive labels, but Gabriel could not readily find the files. That directory is hidden in Finder, and the handoff did not print the literal paths. The screenshot rule now requires a verified full absolute path both as visible text and as a clickable link, with review copies in a visible folder. The project handoff details are in `docs/browser-testing.md`; the shared agent rule applies to other projects too.

### 21 October 2026: payment must not prepare a PDF

Gabriel clarified that the generated PDF is no longer needed and asked to remove generated-return PDF access. A staging preflight for an eligible synthetic case took 12.64 seconds because payment synchronously rendered and stored the PDF before charging. Authorization and retry now check the immutable online guide without rendering or artifact storage. Generated-return PDF and preflight formats, including receipt, revision, sample and development routes, return no PDF bytes. Historical storage remains for audit and rollback; uploaded bank and CIS source documents are outside this correction. The live contract is in `.claude/rules/filing.md` and `.claude/rules/billing.md`.

### 23 October 2026: bank balance-only rows need a structural rule

A live case's dated opening and closing rows were printed inside the bank
transaction table with running balances but no paid-in or paid-out figure.
Two model responses failed at transaction 0 for lacking a payment amount;
their raw response text was not saved, so inclusion of the opening row is an
inference from the source layout. A working Starling statement also had
an opening balance row, but it was undated. Gabriel pointed out that adding a
fixed list of labels would fail for another bank's wording. The bank prompt now
describes balance-only rows by their edge position and empty payment columns;
the parser accepts recognised edge markers while continuing to reject ambiguous
no-amount rows. The scoped rule is in `.claude/rules/document-intake.md`.

### 3 November 2026: source verification rejected ordinary PDF graphics

The first automated running-balance release passed its simplified direct-text
fixtures but rejected two actual statements because the verifier blacklisted
ExtGState, Type3 fonts and XObject resources. Resource presence did not establish
invisible or ambiguous financial evidence. The repair interprets invoked state,
accounts for source codes and glyph paint, and tests the encountered centered
layout and ancillary pages with marked fictional PDFs. Both actual saved parses
were independently matched, privately, before release:191/14pages and70/5pages.
The validator version changes through an additive migration; old rejections remain
history and the governed resume action schedules fresh local checks without AI
resends. Compatibility claims must include actual outcomes, never fixture totals
alone. No bank-name dispatch or staff approval of every document was introduced.

### 3 November 2026: use the ZIP's default admin layout

During the admin top-bar refresh, the chat reference had been inspected under the ZIP's `paper-layout`, and that shell was then used for the admin dashboard header. It made the whole canvas darker and flattened the navbar. Gabriel clarified that the reference for dashboard changes is always the ZIP's `default-layout`. Its header is a sticky, floating rounded card over the lighter page canvas. The admin shell now follows that layout, with a light default for new sessions and stored preferences still respected. The live rule is in `.claude/rules/admin-dashboard.md`.

### 3 November 2026: sidebar spacing and nested icons follow the default layout

The initial sidebar pass changed active states and group labels but retained Quibo's zero-gap menu and icons on Records leaves. Gabriel pointed out that the default template has visible spacing between nav links and text-only nested links. The sidebar now uses `gap-1`, removes the nested icons in both views, and makes invisible group labels pointer-inert so they cannot intercept the collapsed Records flyout. The live rule is in `.claude/rules/admin-dashboard.md`.

### 3 November 2026: selected chat still had its own shadow

The first chat refresh removed `shadow-sm` from the outer inbox frame, but the selected conversation in `ConversationList` still used `shadow-xs`. Gabriel found the remaining elevation when reviewing the live UI. The selected row now follows the default template's flat muted fill and inset ring, with a focused test that rejects shadow classes. The live rule is in `.claude/rules/admin-dashboard.md`.

### 6 November 2026: Campaign 3 WhatsApp uses Meta Cloud API

The first Campaign 3 ad-routing draft described the three submitted WhatsApp
templates as Twilio Content SIDs and deferred configuration on a Twilio login.
Gabriel corrected that Quibo now uses the Facebook/Meta API for this campaign.
Meta WhatsApp Manager showed the three templates active on the production
business account. Each uses first name and refund range in its body plus a
dynamic private-link button. The routing configuration now uses
`meta:<name>:en`, and the Meta sender supplies the button's URL suffix. The
£49 and £149 sample destinations initially lacked the guided offer route and
payment behavior. Those journeys subsequently landed on `develop` behind a
staging-only gate; this branch combines them with exact ad routing and keeps
the Sheet workflow inactive until the combined paths can be tested.

### 8 November 2026: remove internal stock-photo caption from offer heroes

The £49 and £149 offer pages displayed "Video placeholder: illustrative stock
photograph by Ron Lach via Pexels, not a Quibo customer" beneath the hero while
no video URL was configured. Gabriel questioned why a customer-facing campaign
page showed that internal note. The caption was removed from the rendered page;
the photo source remains in a code comment. Desktop and mobile views of both
offer pages were checked without the caption. The live rule is in
`.claude/rules/design-system.md`.
