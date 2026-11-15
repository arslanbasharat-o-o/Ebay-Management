"use client";

import { useTheme } from "next-themes";
import { Toaster } from "sonner";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  LoaderCircle,
  X,
} from "lucide-react";

export function AppToaster() {
  const { resolvedTheme } = useTheme();

  return (
    <Toaster
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      position="top-right"
      closeButton
      duration={4500}
      offset={{ top: 68, right: 18 }}
      mobileOffset={{ top: 68, right: 12, left: 12 }}
      className="app-toaster"
      toastOptions={{ closeButtonAriaLabel: "Dismiss notification" }}
      icons={{
        success: <CheckCircle2 aria-hidden="true" className="size-4" />,
        info: <Info aria-hidden="true" className="size-4" />,
        warning: <AlertTriangle aria-hidden="true" className="size-4" />,
        error: <AlertCircle aria-hidden="true" className="size-4" />,
        loading: <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />,
        close: <X aria-hidden="true" className="size-3" />,
      }}
      style={{ fontFamily: "var(--type-font-sans)" }}
    />
  );
}
