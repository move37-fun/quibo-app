import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useFadeNavigationContext } from '../contexts/FadeNavigationContext';

export function useFadeNavigation() {
  const router = useRouter();
  const fadeNavigation = useFadeNavigationContext();

  const runWithFade = useCallback((action: () => void) => {
    if (!fadeNavigation?.runFadeOut) {
      action();
      return;
    }

    fadeNavigation.runFadeOut(action);
  }, [fadeNavigation]);

  const push = useCallback((...args: Parameters<typeof router.push>) => {
    runWithFade(() => router.push(...args));
  }, [router, runWithFade]);

  const replace = useCallback((...args: Parameters<typeof router.replace>) => {
    runWithFade(() => router.replace(...args));
  }, [router, runWithFade]);

  return {
    ...router,
    push,
    replace,
  };
}
