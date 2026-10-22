# CIS AI admission implementation plan

1. Add failing migration tests for the CIS due table and atomic claim: fourth
   shared slot waits with no claim, earlier spend causes a budget hold, provider
   failures pause, expired prepared permits recover, uncertain transmitted
   requests retain reserve, existing 30/90 guards remain, and the 600-step
   global stop is absent only from the controlled path.
2. Add an additive SQL migration for the CIS due table and controlled claim.
   Keep the old claim RPC intact for rollback. Grant only service-role access.
3. Add the default-off CIS gate and use it in the CIS claim, runner, and tracked
   SDK middleware. Thread the claim's admission ID to the physical request,
   release unused permits, and preserve the existing guarded fallback.
4. Extend CIS recovery to include due rows even when there is no claim. Cover
   Queue and HTTP dispatch, duplicate delivery, saturation and drain in tests.
5. Project waiting, reading, budget/provider hold, and review to customer and
   admin surfaces. Add focused component tests for actionable copy and status.
6. Verify migration, unit and integration suites, full repository tests, lint,
   typecheck, Next build, Cloudflare preview and regression review.
7. Merge the code and enable only the staging CIS gate after Phase 1 production
   verification. Check actual staging bindings/migrations/flags, send synthetic
   delayed and burst documents, capture Edge desktop/mobile evidence, monitor
   cost and queue state, then promote the CIS gate in a separate production PR.
