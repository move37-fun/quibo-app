/**
 * Compatibility shim. The route is now /api/dashboard/authorize.
 *
 * A customer's tab loaded before the rename deploy still POSTs here to authorise
 * their return, and that same request is the one that takes the filing fee, so
 * 404ing it would lose a real authorisation on the live paper-post flow. Re-exports
 * the handler rather than redirecting: a 307 would also work, but this keeps one
 * implementation and so cannot drift from the route it fronts.
 *
 * DELETE in the contract release, together with the admin shim next door and the
 * `authorisedCase` body-key fallback in app/api/prepared-return/route.ts. See
 * docs/superpowers/plans/2026-09-14-american-english-code.md, Task 8.
 */
export { POST } from "../authorize/route";
