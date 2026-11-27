"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { resolvePageTitle } from "@/lib/ui/page-titles";

export function RouteTitleSync() {
  const pathname = usePathname();

  React.useEffect(() => {
    document.title = resolvePageTitle(pathname);
  }, [pathname]);

  return null;
}
