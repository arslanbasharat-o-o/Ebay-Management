"use client";

import * as React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { usePathname } from "next/navigation";
import { pageTransitionVariants } from "@/lib/ui/motion";

export function PageTransition({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const pathname = usePathname();
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      key={pathname ?? "route"}
      className={className}
      initial={reducedMotion ? false : "initial"}
      animate="enter"
      variants={pageTransitionVariants}
    >
      {children}
    </motion.div>
  );
}
