// Test stub for Next.js's `server-only` marker module.
//
// `server-only` has no runtime behaviour — importing it in a client bundle is a
// build-time error, and Next resolves it specially. Under vitest (node env) the
// package isn't resolvable, so server modules that import it (e.g. the Supabase
// service client) can't be pulled into a test. Aliasing it here to this empty module
// lets those modules import cleanly in tests without changing production behaviour.
export {};
