/**
 * Compatibility shim. The route is now .../[batchId]/categorize.
 *
 * Admin-only and short-lived, so the stakes are lower than the customer shim next
 * to /api/dashboard/authorize, but it is kept for the same deploy window and for
 * symmetry, so both disappear in the same contract release rather than one being
 * forgotten. `dynamic` is re-exported because the real route declares it; without
 * that this path would be analysed differently from the route it fronts.
 *
 * DELETE in the contract release. See
 * docs/superpowers/plans/2026-09-14-american-english-code.md, Task 8.
 */
// Declared here rather than re-exported: Next.js rejects a re-exported `dynamic`
// field outright ("it mustn't be reexported"), which typecheck and the unit tests
// both pass over, so only `npm run build` catches it. The value must stay in step
// with the route this shim fronts; the test beside this file asserts exactly that.
export const dynamic = "force-dynamic";
export { POST } from "../categorize/route";
