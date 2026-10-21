# Browser testing with Microsoft Edge

Use a dedicated Edge window for interactive inspection, Playwright for repeatable
checks, and the existing case-study harness for shareable screenshots. Both the
admin helper and authenticated smoke suite allow only local HTTP origins and
`https://staging.quibo.co.uk`, backed by **quibo-test**. They refuse production.

## Open an authenticated testing window

With Node from `.nvmrc`, dependencies installed, and `.dev.vars` containing the
quibo-test Supabase URL, service-role key and anon key:

```sh
npm run dev
# In another terminal:
npm run browser:edge
```

This provisions `quibo-browser-admin@example.com` with the admin role, redeems a
real magic link through `/auth/callback`, checks the rendered admin page, and
opens Edge for manual testing. No email is sent. `ADMIN_DASHBOARD_ENABLED=true`
must be configured on the app. Keep the helper terminal running; close its Edge
window when finished. Close that window before launching another copy.

For staging or a different local port:

```sh
BROWSER_TEST_URL=https://staging.quibo.co.uk npm run browser:edge
BROWSER_TEST_URL=http://localhost:3100 npm run browser:edge
```

Use `npm run browser:admin` with the same URL to export a verified session in
headless Edge without opening a persistent window. Run sign-in commands
sequentially: minting another magic link for the same identity can invalidate
an unredeemed link. Refresh the session when tests redirect to `/login`.

The dedicated account has the normal admin permissions. It does not isolate the
database or disable integrations. Use synthetic cases for mutations and test
payment credentials for payments. Staging may contain colleague records; check
the visible data before sharing a screenshot.

## DevTools MCP

The checked-in `.codex/config.toml` registers `edge-devtools` for this trusted
project. Restart the Codex MCP connection or session after adding the config.
The local `.mcp.json` has the equivalent Claude Code registration. Another
developer can add this entry alongside their existing `mcpServers`:

```json
"edge-devtools": {
  "command": "npx",
  "args": [
    "-y", "chrome-devtools-mcp@1.10.1",
    "--browser-url=http://127.0.0.1:9222",
    "--no-usage-statistics", "--no-performance-crux"
  ]
}
```

Start `browser:edge` before invoking browser tools. The MCP attaches to its
loopback debugging endpoint, sharing the page and signed-in session with you.
Your everyday Edge profile is separate. Usage reporting and CrUX URL submission
are disabled. The pinned MCP version can inspect the DOM and accessibility tree,
capture screenshots, inspect console/network failures and record performance
traces. Start with `list_pages` and pass the returned `pageId` to page tools.

For a UI check: reproduce through real controls, inspect console and failed
requests, capture desktop and narrow views, then verify the same interaction
after the change. Save artifacts under `.superpowers/browser-testing/` and keep
credential-bearing callback URLs out of logs and shared artifacts.

## Automated checks

```sh
npm run test:e2e:edge
# Or target an existing local server:
BROWSER_TEST_URL=http://localhost:3100 npm run test:e2e:edge
```

This runs the default public E2E suite in installed Microsoft Edge. The default
`npm run test:e2e` still uses bundled Chromium. Use an isolated development
environment for the full public suite: tests submit forms, and an existing dev
server or local environment files can connect it to real services. An empty
`webServer.env` does not clear inherited environment or `.dev.vars`.

On a busy development machine, run the unit suite separately from browser
captures with `npm test -- --maxWorkers=2`. Unrestricted concurrent workers can
cause five-second unit-test timeouts and transient disk exhaustion.

The read-only authenticated smoke suite uses the session exported for the exact
origin, including its local hostname and port:

```sh
BROWSER_TEST_URL=http://localhost:3100 npm run browser:admin
BROWSER_TEST_URL=http://localhost:3100 npm run test:e2e:admin

BROWSER_TEST_URL=https://staging.quibo.co.uk npm run browser:admin
BROWSER_TEST_URL=https://staging.quibo.co.uk npm run test:e2e:admin
```

It checks key admin destinations and real sidebar navigation. It does not prove
every administrative mutation. Failures retain screenshots and Playwright
traces under `.superpowers/browser-testing/admin-smoke-results/`. The existing AI-testing E2E remains separately
opt-in because it uploads files, runs models and publishes prompts. Supply its
existing PDF/target settings and set `BROWSER_CHANNEL=msedge`; its
`AI_TEST_E2E_STORAGE_STATE` can point to the session printed by `browser:admin`.
Its failure artifacts stay under `.superpowers/browser-testing/admin-ai-results/`.

Sessions are saved in `.superpowers/browser-testing/admin-staging.json` or
`admin-local-<hostname>-<port>.json`, with mode 600 inside a mode 700 directory.
That directory also holds the dedicated Edge profile. All are ignored by Git.
Treat them, screenshots and traces as private credentials or evidence.

## Screenshot handoff

The **Visual evidence before completion** rule in [CLAUDE.md](../CLAUDE.md)
applies whenever a feature or change affects visible UI. Before the final handoff:

1. Exercise the changed interaction in the dedicated Edge testing profile and
   capture its finished state, after loading and animations settle.
2. Capture desktop and mobile widths where relevant. Prefer focused viewport or
   component images that make the change easy to review; add full-page originals
   or before/after views when they help explain the result.
3. Inspect the actual images. Use synthetic data and keep credentials, private
   links and customer information out of anything shared.
4. Verify that every image file exists. Copy screenshots selected for handoff out
   of hidden directories such as `.superpowers/` into a visible folder such as
   `~/Downloads/quibo-screenshots/`. For each image, show its **full absolute
   filesystem path as visible text** and provide a clickable Markdown link whose
   target is that same absolute path. Embed a preview too when useful, but never
   rely on the preview or a descriptive link label alone to reveal where the file
   lives. For example: `[Desktop result](/absolute/path/desktop-result.png)`
   followed by `/absolute/path/desktop-result.png` on its own line.
5. Report the functional checks alongside the images. If capture is blocked,
   explain why and state which visual checks remain unverified; do not present
   an old screenshot as evidence of the new result.

Backend-only and documentation-only changes need relevant validation evidence
rather than screenshots. Never include session files or traces as screenshot
attachments; keep those in the private directories described above.

## Repeatable screenshots

Provision the test admin once with `browser:admin`, then use the existing
seeded screenshot manifest and synthetic fixtures:

```sh
BROWSER_CHANNEL=msedge npm run shots:capture -- --only admin
BROWSER_CHANNEL=msedge npm run shots:capture -- --only admin --mobile
```

`BROWSER_TEST_URL` also selects the capture origin. Desktop images retain the
existing 1440 × 900 framing and 2× density. Mobile captures use a 390 × 844
viewport and full-page framing, stored under `~/Downloads/quibo-screenshots/mobile/`
so they never overwrite desktop images. This is responsive viewport coverage,
not emulation of a mobile browser. Captures wait for fonts and disable animations.
Failures save a `.failed.png` and `.trace.zip` privately under
`.superpowers/browser-testing/capture-failures/`. Open a trace with
`npx playwright show-trace <path>`.

See [the screenshot harness guide](../scripts/case-study/README.md) for fixture
seeding. Capture signs in as the dedicated test admin; it does not rerun AI
processing. Regenerate the manifest only when the underlying case changes.

References: [Microsoft Edge with Chrome DevTools MCP](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/devtools-mcp-server),
[Playwright Edge support](https://playwright.dev/docs/browsers#google-chrome--microsoft-edge),
[Codex project MCP configuration](https://developers.openai.com/codex/mcp/).
