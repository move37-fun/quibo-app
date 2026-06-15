import React, { createContext, useContext, useMemo, useState } from "react";

type NavigationBarVisibilityContextValue = {
  isHidden: boolean;
  setHidden: (hidden: boolean) => void;
};

const NavigationBarVisibilityContext =
  createContext<NavigationBarVisibilityContextValue>({
    isHidden: false,
    setHidden: () => {},
  });

export function NavigationBarVisibilityProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isHidden, setHidden] = useState(false);

  const value = useMemo(
    () => ({
      isHidden,
      setHidden,
    }),
    [isHidden],
  );

  return (
    <NavigationBarVisibilityContext.Provider value={value}>
      {children}
    </NavigationBarVisibilityContext.Provider>
  );
}

export function useNavigationBarVisibility() {
  return useContext(NavigationBarVisibilityContext);
}
