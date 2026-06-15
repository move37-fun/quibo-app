/**
 * App logger. In development forwards to console; in production no-ops (or forward to Sentry).
 * Use instead of console.* so production logs can be controlled and stripped.
 */
const noop = () => {};

export const logger = {
  debug: __DEV__ ? console.debug.bind(console) : noop,
  info: __DEV__ ? console.info.bind(console) : noop,
  warn: __DEV__ ? console.warn.bind(console) : noop,
  error: __DEV__ ? console.error.bind(console) : noop,
};
