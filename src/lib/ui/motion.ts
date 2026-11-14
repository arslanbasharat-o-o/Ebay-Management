import type { Variants } from "framer-motion";

export const MOTION_TOKENS = {
  duration: {
    fast: 0.14,
    standard: 0.18,
    deliberate: 0.24,
  },
  ease: [0.22, 1, 0.36, 1] as const,
} as const;

export const pageTransitionVariants = {
  initial: { opacity: 0, y: 5 },
  enter: {
    opacity: 1,
    y: 0,
    transition: {
      duration: MOTION_TOKENS.duration.standard,
      ease: MOTION_TOKENS.ease,
    },
  },
} satisfies Variants;

export const surfaceTransitionVariants = {
  initial: { opacity: 0, y: 4, scale: 0.985 },
  enter: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: MOTION_TOKENS.duration.standard,
      ease: MOTION_TOKENS.ease,
    },
  },
} satisfies Variants;
