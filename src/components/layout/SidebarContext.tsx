"use client";

import * as React from "react";
import { TooltipProvider } from "@/components/ui/tooltip";

export interface SidebarContextValue {
  isCollapsed: boolean;
  lockedCollapsed: boolean;
  setIsCollapsed: (value: boolean | ((prev: boolean) => boolean)) => void;
  toggleSidebar: () => void;
}

export const SidebarContext = React.createContext<SidebarContextValue | undefined>(undefined);

const STORAGE_KEY = "ebay_sidebar_collapsed_v2";
const COOKIE_NAME = "ebay_sidebar_collapsed_v2";

export function SidebarProvider({
  children,
  defaultCollapsed = true,
  lockedCollapsed = false,
}: {
  children: React.ReactNode;
  defaultCollapsed?: boolean;
  lockedCollapsed?: boolean;
}) {
  const [isCollapsed, setIsCollapsedState] = React.useState<boolean>(lockedCollapsed || defaultCollapsed);

  React.useEffect(() => {
    try {
      // Clean up legacy key so old expanded state does not linger in browser
      localStorage.removeItem("rma_sidebar_collapsed");
      document.cookie = "rma_sidebar_collapsed=; path=/; max-age=0;";
      const initiallyCollapsed = lockedCollapsed || defaultCollapsed;
      setIsCollapsedState(initiallyCollapsed);
      localStorage.setItem(STORAGE_KEY, String(initiallyCollapsed));
      document.cookie = `${COOKIE_NAME}=${initiallyCollapsed}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {
      // ignore
    }
  }, [defaultCollapsed, lockedCollapsed]);

  const setIsCollapsed = React.useCallback(
    (value: boolean | ((prev: boolean) => boolean)) => {
      setIsCollapsedState((prev) => {
        if (lockedCollapsed) return true;
        const next = typeof value === "function" ? value(prev) : value;
        try {
          localStorage.setItem(STORAGE_KEY, String(next));
          document.cookie = `${COOKIE_NAME}=${next}; path=/; max-age=31536000; SameSite=Lax`;
        } catch {
          // ignore
        }
        return next;
      });
    },
    [lockedCollapsed]
  );

  const toggleSidebar = React.useCallback(() => {
    setIsCollapsed((prev) => !prev);
  }, [setIsCollapsed]);

  const value = React.useMemo(
    () => ({ isCollapsed: lockedCollapsed || isCollapsed, lockedCollapsed, setIsCollapsed, toggleSidebar }),
    [isCollapsed, lockedCollapsed, setIsCollapsed, toggleSidebar]
  );

  return (
    <SidebarContext.Provider value={value}>
      <TooltipProvider delayDuration={150}>{children}</TooltipProvider>
    </SidebarContext.Provider>
  );
}

export function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    return {
      isCollapsed: false,
      lockedCollapsed: false,
      setIsCollapsed: () => {},
      toggleSidebar: () => {},
    };
  }
  return context;
}
