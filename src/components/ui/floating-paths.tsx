"use client";

import React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

export interface FloatingPathsProps {
  position?: number;
  className?: string;
}

/**
 * FloatingPaths Background Component
 * Uses Framer Motion hardware-accelerated GPU transforms to create a serene,
 * butter-smooth flowing wave backdrop.
 *
 * Layer isolation (contain: strict, -z-10, pointer-events-none) ensures that
 * scrolling, clicking, and front-layer UI are never disrupted or repainted.
 */
export function FloatingPaths({
  position = -1,
  className,
}: FloatingPathsProps) {
  // Primary wave group: 8 paths flowing along primary trajectory
  const primaryPaths = React.useMemo(() => {
    return Array.from({ length: 8 }, (_, i) => ({
      id: `p-${i}`,
      d: `M-${360 - i * 16 * position} -${170 + i * 18}C-${
        360 - i * 16 * position
      } -${170 + i * 18} -${290 - i * 16 * position} ${210 - i * 18} ${
        160 - i * 16 * position
      } ${340 - i * 18}C${620 - i * 16 * position} ${470 - i * 18} ${
        690 - i * 16 * position
      } ${880 - i * 18} ${690 - i * 16 * position} ${880 - i * 18}`,
      width: 0.65 + i * 0.06,
      opacity: 0.08 + (i % 4) * 0.03,
    }));
  }, [position]);

  // Secondary counter-wave group: 8 paths creating depth and layered flow
  const secondaryPaths = React.useMemo(() => {
    return Array.from({ length: 8 }, (_, i) => ({
      id: `s-${i}`,
      d: `M-${280 - i * 14 * position} -${140 + i * 16}C-${
        280 - i * 14 * position
      } -${140 + i * 16} -${210 - i * 14 * position} ${240 - i * 16} ${
        220 - i * 14 * position
      } ${380 - i * 16}C${660 - i * 14 * position} ${510 - i * 16} ${
        740 - i * 14 * position
      } ${920 - i * 16} ${740 - i * 14 * position} ${920 - i * 16}`,
      width: 0.55 + i * 0.05,
      opacity: 0.06 + (i % 4) * 0.025,
    }));
  }, [position]);

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none fixed inset-0 -z-10 select-none overflow-hidden",
        className
      )}
      style={{
        contain: "strict",
        transform: "translate3d(0, 0, 0)",
        WebkitTransform: "translate3d(0, 0, 0)",
        willChange: "transform",
      }}
    >
      <motion.svg
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 1.2, ease: "easeOut" }}
        className="h-full w-full pointer-events-none text-slate-800/40 dark:text-blue-200/20"
        viewBox="0 0 696 316"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
      >
        {/* Primary floating group - smooth GPU compositor transform */}
        <motion.g
          animate={{
            x: [0, 22 * position, 0],
            y: [-8, 8, -8],
          }}
          transition={{
            duration: 24,
            repeat: Number.POSITIVE_INFINITY,
            ease: "easeInOut",
          }}
        >
          {primaryPaths.map((path) => (
            <path
              key={path.id}
              d={path.d}
              stroke="currentColor"
              strokeWidth={path.width}
              strokeOpacity={path.opacity}
            />
          ))}
        </motion.g>

        {/* Counter-flow group - opposite phase for organic silk fluidity */}
        <motion.g
          animate={{
            x: [0, -18 * position, 0],
            y: [8, -8, 8],
          }}
          transition={{
            duration: 30,
            repeat: Number.POSITIVE_INFINITY,
            ease: "easeInOut",
          }}
        >
          {secondaryPaths.map((path) => (
            <path
              key={path.id}
              d={path.d}
              stroke="currentColor"
              strokeWidth={path.width}
              strokeOpacity={path.opacity}
            />
          ))}
        </motion.g>
      </motion.svg>
    </div>
  );
}

export interface FloatingPathsBackgroundProps {
  position?: number;
  className?: string;
  children?: React.ReactNode;
}

export function FloatingPathsBackground({
  position = -1,
  children,
  className,
}: FloatingPathsBackgroundProps) {
  return (
    <div
      className={cn(
        "relative min-h-screen w-full overflow-hidden isolate",
        className
      )}
    >
      {/* Background layer: completely isolated on GPU layer behind content */}
      <FloatingPaths position={position} />

      {/* Front layer: elevated and isolated so clicks and scroll are uninterrupted */}
      <div className="relative z-10 w-full flex flex-col items-center justify-center">
        {children}
      </div>
    </div>
  );
}

export default function FloatingPathsBackgroundExample() {
  return (
    <FloatingPathsBackground
      className="flex aspect-16/9 items-center justify-center"
      position={-1}
    />
  );
}
