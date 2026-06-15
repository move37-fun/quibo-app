/**
 * Expo config plugin: forces Bouncy Castle (required by expo-updates) to resolve
 * from Maven Central only, avoiding JitPack resolution failures (e.g. HTTP 521).
 * Injects an exclusiveContent block into the root android/build.gradle.
 */

const { withProjectBuildGradle } = require('@expo/config-plugins');

const BOUNCY_CASTLE_BLOCK = `    // Bouncy Castle (expo-updates) must resolve from Maven Central only to avoid JitPack 521.
    exclusiveContent {
      forRepository { maven { url "https://repo.maven.apache.org/maven2/" } }
      filter { includeGroup "org.bouncycastle" }
    }
`;

function withAndroidBouncyCastleMaven(config) {
  return withProjectBuildGradle(config, (config) => {
    let contents = config.modResults.contents;
    if (typeof contents !== 'string') return config;

    // Idempotent: skip if we already injected the block.
    if (contents.includes('includeGroup "org.bouncycastle"')) return config;

    // Normalize line endings so matching works on EAS (e.g. \r\n from template).
    contents = contents.replace(/\r\n/g, '\n');

    // Strategy A: regex replace — mavenCentral() then optional whitespace then JitPack maven line.
    const strategyARegex = /(mavenCentral\(\)\s*\n)(\s*maven\s*\{\s*url\s*['"]https:\/\/www\.jitpack\.io['"]\s*\})/;
    const afterA = contents.replace(strategyARegex, `$1${BOUNCY_CASTLE_BLOCK}\n$2`);
    if (afterA !== contents) {
      config.modResults.contents = afterA;
      return config;
    }

    // Strategy B: insert immediately before the JitPack maven line (preserves any indentation).
    const jitpackLineRegex = /(\s*maven\s*\{\s*url\s*['"]https:\/\/www\.jitpack\.io['"]\s*\})/;
    const afterB = contents.replace(jitpackLineRegex, `${BOUNCY_CASTLE_BLOCK}\n$1`);
    if (afterB !== contents) {
      config.modResults.contents = afterB;
      return config;
    }

    return config;
  });
}

module.exports = withAndroidBouncyCastleMaven;
