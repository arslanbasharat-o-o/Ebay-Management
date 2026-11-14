"use client";

import * as React from "react";
import { TooltipProvider } from "@/components/ui/tooltip";

interface SidebarContextValue {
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

      if (lockedCollapsed) {
        setIsCollapsedState(true);
        localStorage.setItem(STORAGE_KEY, "true");
        document.cookie = `${COOKIE_NAME}=true; path=/; max-age=31536000; SameSite=Lax`;
        return;
      }

      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored !== null) {
        setIsCollapsedState(stored === "true");
      } else {
        setIsCollapsedState(defaultCollapsed);
        localStorage.setItem(STORAGE_KEY, String(defaultCollapsed));
      }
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

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (lockedCollapsed) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
        const target = event.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
        ) {
          return;
        }
        event.preventDefault();
        toggleSidebar();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lockedCollapsed, toggleSidebar]);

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
