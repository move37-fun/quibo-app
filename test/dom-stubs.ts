/**
 * Browser APIs jsdom doesn't implement, stubbed for the component tests.
 *
 * Imported explicitly by the component test files that run under
 * `// @vitest-environment jsdom` — NOT registered as a global `setupFiles`, because the
 * other 550 tests run in the node environment where `window` doesn't exist and these
 * assignments would throw.
 *
 * Each stub is here for a specific call site rather than as blanket defensiveness — "jsdom
 * is incomplete" doesn't tell the next person which line blew up, so they're named.
 */

/**
 * A working `localStorage`.
 *
 * Not paranoia — on Node 25 the runtime defines its OWN global `localStorage`, and with
 * no `--localstorage-file` it is a bare `{}` with no Storage methods. That global wins
 * over jsdom's implementation, so `typeof localStorage !== "undefined"` (the guard
 * AdminThemeProvider uses before reading its theme preference) passes and the very next
 * `.getItem()` throws "is not a function". Probed and confirmed under jsdom 29.1.1 +
 * Node 25.9: the object's prototype is plain `Object` and `getItem` is `undefined`.
 *
 * The app code is fine — that read is inside a client-only effect — so this is fixed in
 * the harness rather than by weakening the component's guard.
 */
if (typeof localStorage?.getItem !== "function") {
  const store = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    writable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() {
        return store.size;
      },
    },
  });
}

/**
 * AdminThemeProvider's resolve effect calls `window.matchMedia(...)` UNGUARDED once the
 * preference is "system", which is its initial state — the optional-chained call is only
 * inside `prefersDark()`. Without this, rendering the provider throws a TypeError before
 * any assertion runs.
 */
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/**
 * cmdk observes its list container to keep the selected item in view; admin
 * table headers observe rendered widths for accessible resize values.
 *
 * NB: the guard is a `typeof` check on the property, not `"ResizeObserver" in window` —
 * the latter narrows `window` itself to `never` (it's a declared member of Window in
 * lib.dom), so the assignment below stops type-checking.
 */
if (typeof window.ResizeObserver === "undefined") {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof window.ResizeObserver;
}

/** cmdk scrolls the selected item into view on every keyboard move. */
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

/**
 * Base UI's DialogStore (via utils/popups/popupStoreUtils) reads `getAnimations()` to wait
 * for an exit animation before unmounting the popup. An empty list means "nothing to wait
 * for", which is what we want in tests.
 */
if (!Element.prototype.getAnimations) {
  Element.prototype.getAnimations = () => [];
}
