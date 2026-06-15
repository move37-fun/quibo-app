/**
 * Expo config plugin: rewrites ios/.xcode.env so NODE_BINARY is the absolute path
 * to the Node that ran prebuild (process.execPath). Xcode build phases use a minimal
 * PATH, so the default `export NODE_BINARY=$(command -v node)` often resolves to
 * nothing or the wrong binary, breaking Metro during Release bundles.
 */

const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('@expo/config-plugins');

/** Escape a path for use inside double quotes in a POSIX shell assignment. */
function escapeForDoubleQuotedShell(value) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function withIosXcodeEnvNodeBinary(config) {
  return withDangerousMod(config, [
    'ios',
    async (cfg) => {
      // platformProjectRoot is the `ios/` folder (not the repo root).
      const envPath = path.join(cfg.modRequest.platformProjectRoot, '.xcode.env');
      const nodeBinary = process.execPath;
      const line = `export NODE_BINARY="${escapeForDoubleQuotedShell(nodeBinary)}"`;

      let contents = '';
      try {
        contents = await fs.promises.readFile(envPath, 'utf8');
      } catch {
        // Rare: prebuild should always emit .xcode.env before mods run.
        contents = '';
      }

      if (/^export NODE_BINARY=/m.test(contents)) {
        contents = contents.replace(/^export NODE_BINARY=.*$/m, line);
      } else if (contents.trim()) {
        contents = `${contents.replace(/\s*$/, '')}\n\n${line}\n`;
      } else {
        contents = `# NODE_BINARY: absolute path so Xcode script phases do not rely on PATH (see withIosXcodeEnvNodeBinary).
${line}
`;
      }

      await fs.promises.writeFile(envPath, contents, 'utf8');
      return cfg;
    },
  ]);
}

module.exports = withIosXcodeEnvNodeBinary;
