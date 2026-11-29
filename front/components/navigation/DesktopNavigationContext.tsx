import { isHomeConversationRoute } from "@app/components/navigation/config";
import { useAppRouter } from "@app/lib/platform";
import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

interface DesktopNavigationContextType {
  isNavigationBarOpen: boolean;
  toggleNavigationBar: () => void;
  setIsNavigationBarOpen: (open: boolean) => void;
}

const DesktopNavigationContext =
  createContext<DesktopNavigationContextType | null>(null);

interface DesktopNavigationProviderProps {
  children: ReactNode;
  defaultOpen?: boolean;
}

export function NoOpDesktopNavigationProvider({
  children,
}: DesktopNavigationProviderProps) {
  const value = useMemo(
    () => ({
      setIsNavigationBarOpen: () => {},
      toggleNavigationBar: () => {},
      isNavigationBarOpen: false,
    }),
    []
  );

  return (
    <DesktopNavigationContext.Provider value={value}>
      {children}
    </DesktopNavigationContext.Provider>
  );
}

export function DesktopNavigationProvider({
  children,
  defaultOpen = true,
}: DesktopNavigationProviderProps) {
  const router = useAppRouter();

  // The panel opens only where it helps: closed by default on the home
  // screen (near-empty by design), open elsewhere. Until the user toggles
  // it themselves, the open state follows this per-route default.
  const routeDefaultOpen = isHomeConversationRoute(router.pathname ?? "")
    ? false
    : defaultOpen;

  const [isNavigationBarOpen, setNavigationBarOpenState] =
    useState(routeDefaultOpen);
  const hasUserToggledRef = useRef(false);

  useEffect(() => {
    if (!hasUserToggledRef.current) {
      setNavigationBarOpenState(routeDefaultOpen);
    }
  }, [routeDefaultOpen]);

  const setIsNavigationBarOpen = useCallback((open: boolean) => {
    hasUserToggledRef.current = true;
    setNavigationBarOpenState(open);
  }, []);

  const toggleNavigationBar = useCallback(() => {
    hasUserToggledRef.current = true;
    setNavigationBarOpenState((prev) => !prev);
  }, []);

  const value = useMemo(
    () => ({
      setIsNavigationBarOpen,
      toggleNavigationBar,
      isNavigationBarOpen,
    }),
    [setIsNavigationBarOpen, toggleNavigationBar, isNavigationBarOpen]
  );

  return (
    <DesktopNavigationContext.Provider value={value}>
      {children}
    </DesktopNavigationContext.Provider>
  );
}

export function useDesktopNavigation() {
  const context = useContext(DesktopNavigationContext);
  if (!context) {
    throw new Error(
      "useDesktopNavigation must be used within a DesktopNavigationProvider"
    );
  }
  return context;
}
