import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      // `server-only` is a Next build-time marker with no runtime behaviour and isn't
      // resolvable under node; stub it so server modules import cleanly in tests.
      "server-only": fileURLToPath(
        new URL("./test/stubs/server-only.ts", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["**/*.test.{ts,tsx}"],
    // `.claude/worktrees/` holds throwaway git worktrees of THIS repo (created by the
    // agent workflow), so without this every test file exists two or three times over.
    // Those checkouts have no node_modules of their own, so React resolves to null and
    // the component tests die with `Cannot read properties of null (reading 'useContext')`
    // — which reads like a bug in our code rather than a stray directory. Vite's glob
    // descends into dot-directories; tsc skips them from wildcard `include` automatically
    // and biome.json lists `!.claude`, which is why only Vitest needs this.
    //
    // Spreading configDefaults.exclude is REQUIRED: setting `exclude` REPLACES Vitest's
    // defaults, so a bare pattern here would silently re-enable **/node_modules/**.
    exclude: [
      ...configDefaults.exclude,
      "**/.claude/worktrees/**",
      "**/.worktrees/**",
    ],
    // MetaPixel captures NEXT_PUBLIC_META_PIXEL_ID at module scope, so it must be
    // present before import or the component returns null on every route and its
    // route-gating test would pass without testing anything. A dummy ID keeps the
    // gate exercisable; no test performs a real network call.
    env: { NEXT_PUBLIC_META_PIXEL_ID: "0000000000000000" },
  },
});
