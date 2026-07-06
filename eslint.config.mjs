import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

// Next 16's `eslint-config-next` ships native ESLint flat-config arrays, so we
// compose them directly — no more `FlatCompat` bridge (Next 15 shipped legacy
// eslintrc-format configs that had to be adapted into flat config).
const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    rules: {
      // Restore the pre-rewrite intent (lost in the Expo→Next migration): no stray
      // console logging, but deliberate server-side error/warn logging is allowed.
      // console.info/log/debug stay flagged, so intentional dev-visibility logs keep
      // their narrow, commented eslint-disable.
      "no-console": ["warn", { allow: ["warn", "error"] }],
      // eslint-plugin-react-hooks v7 (bundled with eslint-config-next 16) added
      // this React-Compiler rule as an error. Our three hits are SSR-guarded
      // localStorage/init-on-mount effects — reading them in a useState initializer
      // would cause hydration mismatches, so the effect is correct here. Keep it
      // visible as a warning rather than erroring or forcing a behavioural refactor.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      ".open-next/**",
      // Legacy Expo leftover from the previous app (pending cleanup) — not part
      // of this Next.js codebase, so out of lint scope.
      ".expo/**",
      "next-env.d.ts",
      // Generated — not hand-authored, so not linted.
      "cloudflare-env.d.ts",
      "lib/supabase/database.types.ts",
      // Self-contained throwaway sandbox (own package.json/lockfile); its
      // console output is the point — not part of the app's lint scope.
      "hmrc-sandbox-test/**",
    ],
  },
];

export default eslintConfig;
