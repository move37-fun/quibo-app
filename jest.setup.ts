// Global Jest setup for Expo SDK 55 / React Native 0.83.
// Mocks libraries that require a native runtime so snapshot and unit tests can run in Node.

// Provide dummy Supabase env vars so the typed client can initialize without throwing.
process.env.EXPO_PUBLIC_SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL ?? "https://example.supabase.co";
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "test_anon_key";

// Use React Native Gesture Handler's recommended Jest setup.
// eslint-disable-next-line @typescript-eslint/no-require-imports
require("react-native-gesture-handler/jestSetup");

// Mock @expo/vector-icons so Icon components don't trigger async setState (avoids act() warnings).
// react-native-paper requires('@expo/vector-icons/MaterialCommunityIcons').default, so we mock both.
jest.mock("@expo/vector-icons", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  const SyncIcon = (props: any) => React.createElement("Icon", props);
  return {
    MaterialCommunityIcons: SyncIcon,
    default: SyncIcon,
  };
});
jest.mock("@expo/vector-icons/MaterialCommunityIcons", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  const SyncIcon = (props: any) => React.createElement("Icon", props);
  return { default: SyncIcon };
});

// Mock AsyncStorage with the official Jest mock so contexts using it work in tests.
jest.mock("@react-native-async-storage/async-storage", () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

// Mock @supabase/supabase-js so no real network clients or timers are started in tests.
jest.mock("@supabase/supabase-js", () => {
  const fakeClient = {
    auth: {
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
      getSession: async () => ({ data: { session: null }, error: null }),
    },
  };

  return {
    createClient: () => fakeClient,
    SupabaseClient: function () {},
  };
});

// Mock Sentry so importing @sentry/react-native does not start internal timers (Jest "did not exit" warning).
jest.mock("@sentry/react-native", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  const ErrorBoundary = ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  return {
    __esModule: true,
    init: jest.fn(),
    getGlobalScope: () => ({ setTag: jest.fn() }),
    setUser: jest.fn(),
    addBreadcrumb: jest.fn(),
    ErrorBoundary,
  };
});

// Mock react-native-reanimated with a minimal, self-contained implementation.
// Includes useSharedValue/useAnimatedStyle/withTiming so components like List can render in tests.
jest.mock("react-native-reanimated", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");

  const createChainedAnimation = () => {
    const chain = {
      duration: () => chain,
      easing: () => chain,
      delay: () => chain,
    };
    return chain;
  };

  const Easing = {
    bezier: () => () => {},
  };

  const FadeInDown = createChainedAnimation();

  const AnimatedView = (props: any) =>
    React.createElement("AnimatedView", props, props.children);

  function useSharedValue(initial: number) {
    return { value: initial };
  }

  function useAnimatedStyle(_fn: () => object) {
    return {};
  }

  function withTiming(_toValue: number) {
    return 0;
  }

  function withRepeat(_animation: unknown) {
    return 0;
  }

  function interpolate(_value: number, _inputRange: number[], _outputRange: number[]) {
    return 0;
  }

  function interpolateColor(
    _value: number,
    _inputRange: number[],
    _outputRange: string[],
  ) {
    return _outputRange[0] ?? "transparent";
  }

  // Stub for gesture-handler ReanimatedSwipeable; returns the component as-is so tests can load.
  function createAnimatedComponent(Component: any) {
    return Component;
  }

  const Reanimated = {
    __esModule: true,
    default: {
      View: AnimatedView,
      createAnimatedComponent,
    },
    View: AnimatedView,
    Easing,
    FadeInDown,
    useSharedValue,
    useAnimatedStyle,
    withTiming,
    withRepeat,
    interpolate,
    interpolateColor,
    createAnimatedComponent,
  };

  return Reanimated;
});

// Mock react-native-worklets so tests do not require native initialization.
jest.mock("react-native-worklets", () => {
  const createSerializable = <T>(value: T): T => value;
  const createSynchronizable = <T>(value: T): T => value;

  return {
    // Newer Reanimated uses these helpers from react-native-worklets.
    createSerializable,
    createSynchronizable,
    // Minimal Worklets API surface for any direct consumers.
    Worklets: {
      createRunAsync:
        (fn: (...args: any[]) => any) =>
        (...args: any[]) =>
          Promise.resolve(fn(...args)),
      createRunOnUI:
        (fn: (...args: any[]) => any) =>
        (...args: any[]) =>
          fn(...args),
    },
  };
});

