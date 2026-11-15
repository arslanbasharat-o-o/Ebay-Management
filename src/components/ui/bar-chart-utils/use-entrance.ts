"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type EntrancePhase = "static" | "armed" | "play";

export interface UseEntranceOptions {
  trigger?: "load" | "in-view";
  once?: boolean;
  amount?: number;
  play?: boolean;
}

export function useEntrance<T extends HTMLElement = HTMLElement>(
  options: UseEntranceOptions = {}
): [(node: T | null) => void, EntrancePhase, boolean] {
  const { trigger = "in-view", once = true, amount = 0.1, play } = options;

  const [phase, setPhase] = useState<EntrancePhase>(() => {
    if (play === false) return "static";
    if (play === true) return "play";
    return "armed";
  });
  const [inView, setInView] = useState(false);
  const elementRef = useRef<T | null>(null);

  useEffect(() => {
    if (play !== undefined) {
      setPhase(play ? "play" : "static");
    }
  }, [play]);

  const observe = useCallback(
    (node: T | null) => {
      elementRef.current = node;
      if (!node) return;

      if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") {
        setPhase("play");
        setInView(true);
        return;
      }

      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setPhase("static");
        setInView(true);
        return;
      }

      if (trigger === "load") {
        setPhase("play");
        setInView(true);
        return;
      }

      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) {
            setInView(true);
            setPhase("play");
            if (once) {
              observer.disconnect();
            }
          } else if (!once) {
            setInView(false);
            setPhase("armed");
          }
        },
        { threshold: amount }
      );

      observer.observe(node);

      return () => observer.disconnect();
    },
    [trigger, once, amount]
  );

  return [observe, phase, inView];
}
