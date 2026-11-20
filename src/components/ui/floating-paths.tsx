"use client";

import React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

export interface FloatingPathsProps {
  position?: number;
  className?: string;
}

/**
 * FloatingPaths Standalone Background Layer
 * Renders the 36 generative animated SVG paths designed to flow behind UI elements.
 * Calibrated opacities and currentColor inheritance ensure it looks soft, serene,
 * and elegant across both dark and light themes without visual noise or glare.
 */
export function FloatingPaths({
  position = 1,
  className,
}: FloatingPathsProps) {
  // Deterministic 36 Bézier paths matching the exact mathematical flow formula
  const paths = React.useMemo(() => {
    return Array.from({ length: 36 }, (_, i) => ({
      id: i,
      d: `M-${380 - i * 5 * position} -${189 + i * 6}C-${
        380 - i * 5 * position
      } -${189 + i * 6} -${312 - i * 5 * position} ${216 - i * 6} ${
        152 - i * 5 * position
      } ${343 - i * 6}C${616 - i * 5 * position} ${470 - i * 6} ${
        684 - i * 5 * position
      } ${875 - i * 6} ${684 - i * 5 * position} ${875 - i * 6}`,
      width: 0.5 + i * 0.03,
      // Ambient calibrated stroke opacity: soft gradient from 0.06 up to 0.24 max
      // Prevents harsh glare in dark mode and heavy black streaks in light mode
      strokeOpacity: 0.06 + (i / 36) * 0.18,
      // Deterministic staggered duration (20s to 30s) prevents SSR hydration mismatches
      duration: 20 + ((i * 7) % 11),
    }));
  }, [position]);

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none fixed inset-0 select-none overflow-hidden z-0",
        className
      )}
      style={{
        maskImage:
          "radial-gradient(ellipse 90% 80% at 50% 50%, #000 75%, transparent 100%)",
        WebkitMaskImage:
          "radial-gradient(ellipse 90% 80% at 50% 50%, #000 75%, transparent 100%)",
      }}
    >
      <svg
        className="h-full w-full pointer-events-none text-slate-800/30 dark:text-slate-200/20"
        viewBox="0 0 696 316"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
      >
        {paths.map((path) => (
          <motion.path
            key={path.id}
            d={path.d}
            stroke="currentColor"
            strokeWidth={path.width}
            strokeOpacity={path.strokeOpacity}
            initial={{ pathLength: 0.3, opacity: 0.6 }}
            animate={{
              pathLength: 1,
              opacity: [0.3, 0.6, 0.3],
              pathOffset: [0, 1, 0],
            }}
            transition={{
              duration: path.duration,
              repeat: Number.POSITIVE_INFINITY,
              ease: "linear",
            }}
          />
        ))}
      </svg>
    </div>
  );
}

export interface FloatingPathsBackgroundProps {
  position?: number;
  className?: string;
  children?: React.ReactNode;
}

/**
 * FloatingPathsBackground Wrapper
 * Wraps page or section content with full-viewport floating paths backdrop.
 */
export function FloatingPathsBackground({
  position = 1,
  children,
  className,
}: FloatingPathsBackgroundProps) {
  const paths = React.useMemo(() => {
    return Array.from({ length: 36 }, (_, i) => ({
      id: i,
      d: `M-${380 - i * 5 * position} -${189 + i * 6}C-${
        380 - i * 5 * position
      } -${189 + i * 6} -${312 - i * 5 * position} ${216 - i * 6} ${
        152 - i * 5 * position
      } ${343 - i * 6}C${616 - i * 5 * position} ${470 - i * 6} ${
        684 - i * 5 * position
      } ${875 - i * 6} ${684 - i * 5 * position} ${875 - i * 6}`,
      width: 0.5 + i * 0.03,
      strokeOpacity: 0.06 + (i / 36) * 0.18,
      duration: 20 + ((i * 7) % 11),
    }));
  }, [position]);

  return (
    <div className={cn("relative min-h-screen w-full overflow-hidden bg-background isolate", className)}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 select-none overflow-hidden z-0"
        style={{
          maskImage:
            "radial-gradient(ellipse 90% 80% at 50% 50%, #000 75%, transparent 100%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 90% 80% at 50% 50%, #000 75%, transparent 100%)",
        }}
      >
        <svg
          className="h-full w-full pointer-events-none text-slate-800/30 dark:text-slate-200/20"
          viewBox="0 0 696 316"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
        >
          {paths.map((path) => (
            <motion.path
              key={path.id}
              d={path.d}
              stroke="currentColor"
              strokeWidth={path.width}
              strokeOpacity={path.strokeOpacity}
              initial={{ pathLength: 0.3, opacity: 0.6 }}
              animate={{
                pathLength: 1,
                opacity: [0.3, 0.6, 0.3],
                pathOffset: [0, 1, 0],
              }}
              transition={{
                duration: path.duration,
                repeat: Number.POSITIVE_INFINITY,
                ease: "linear",
              }}
            />
          ))}
        </svg>
      </div>
      <div className="relative z-10 w-full flex flex-col items-center justify-center">
        {children}
      </div>
    </div>
  );
}

// --- Demo Example ---
export default function FloatingPathsBackgroundExample() {
  return (
    <FloatingPathsBackground
      className="flex aspect-16/9 items-center justify-center"
      position={-1}
    >
      <div className="text-center">
        <h2 className="text-2xl font-bold tracking-tight">Floating Paths</h2>
      </div>
    </FloatingPathsBackground>
  );
}
