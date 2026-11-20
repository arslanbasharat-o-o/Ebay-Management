"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

interface UploadAnimationProps {
  className?: string;
  size?: "sm" | "md" | "lg";
  text?: string;
}

/**
 * Animated picture/file upload loader showing an upload arrow
 * transferring directly into a laptop screen in a smooth continuous loop.
 * Note: Video REC indicator has been deliberately removed as requested.
 */
export function UploadAnimation({
  className,
  size = "md",
  text,
}: UploadAnimationProps) {
  // Scale multipliers based on size
  const scale = size === "sm" ? 0.65 : size === "lg" ? 1.2 : 0.85;

  return (
    <div className={cn("flex flex-col items-center justify-center gap-2", className)}>
      <div
        className="upload-anim-root"
        style={{
          transform: `scale(${scale})`,
          transformOrigin: "center center",
          height: `${70 * scale}px`,
          width: `${120 * scale}px`,
        }}
      >
        <div className="upload-loader">
          <div className="upload-laptop">
            <div className="laptop-b" />
            <svg
              className="laptop-t"
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 42 30"
              aria-hidden="true"
            >
              <path
                d="M21 1H5C2.78 1 1 2.78 1 5V25a4 4 90 004 4H37a4 4 90 004-4V5c0-2.22-1.8-4-4-4H21"
                pathLength={100}
                strokeWidth={2}
                stroke="currentColor"
                fill="none"
              />
            </svg>
          </div>
          <div className="upload-arrow-icon" />
        </div>
      </div>

      {text && (
        <span className="text-xs font-medium text-foreground tracking-wide animate-pulse">
          {text}
        </span>
      )}

      <style jsx>{`
        .upload-anim-root {
          display: flex;
          align-items: center;
          justify-content: center;
          position: relative;
        }

        .upload-loader {
          --c: #3b82f6;
          position: relative;
          width: 110px;
          height: 70px;
        }

        :global(.dark) .upload-loader {
          --c: #60a5fa;
        }

        .upload-laptop {
          position: absolute;
          left: 50%;
          top: 45%;
          transform: translate(-50%, -50%);
          width: 78px;
          height: 52px;
          perspective: 160px;
          perspective-origin: 50% 0%;
          transform-style: preserve-3d;
          animation: laptopPulse 2.4s ease-in-out infinite;
        }

        @keyframes laptopPulse {
          0%, 100% {
            transform: translate(-50%, -50%) scale(1);
          }
          45% {
            transform: translate(-50%, -52%) scale(1.02);
          }
          55% {
            transform: translate(-50%, -49%) scale(0.99);
          }
        }

        .laptop-b {
          position: absolute;
          left: 0;
          right: 0;
          bottom: 0;
          height: 4px;
          background: var(--c);
          border-bottom-left-radius: 6px;
          border-bottom-right-radius: 6px;
          box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        }

        .laptop-t {
          margin: 0 8px;
          color: var(--c);
          transform-origin: 50% 100%;
          animation: laptopScreen 2.4s ease-in-out infinite;
        }

        @keyframes laptopScreen {
          0%, 20%, 100% {
            transform: rotateX(-6deg);
            opacity: 0.9;
          }
          45% {
            transform: rotateX(2deg);
            opacity: 1;
            filter: drop-shadow(0 0 6px var(--c));
          }
          60% {
            transform: rotateX(-8deg);
            opacity: 0.95;
          }
        }

        .upload-arrow-icon {
          position: absolute;
          width: 26px;
          height: 26px;
          background: var(--c);
          border-radius: 999px;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          animation: arrowFloat 2.4s ease-in-out infinite;
          isolation: isolate;
          z-index: 2;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        @keyframes arrowFloat {
          0% {
            transform: translate(-50%, 26px) scale(0.4);
            opacity: 0;
          }
          15% {
            opacity: 1;
            transform: translate(-50%, 16px) scale(0.85);
          }
          45% {
            transform: translate(-50%, -10px) scale(1);
            opacity: 1;
            box-shadow: 0 0 12px var(--c);
          }
          65% {
            transform: translate(-50%, -16px) scale(0.7);
            opacity: 0.6;
          }
          80%, 100% {
            transform: translate(-50%, -24px) scale(0.2);
            opacity: 0;
          }
        }

        /* Upward arrow head */
        .upload-arrow-icon::before {
          content: "";
          position: absolute;
          top: 36%;
          left: 50%;
          width: 8px;
          height: 8px;
          border-top: 2.5px solid #ffffff;
          border-left: 2.5px solid #ffffff;
          transform: translate(-50%, -50%) rotate(45deg);
        }

        /* Upward arrow stem */
        .upload-arrow-icon::after {
          content: "";
          position: absolute;
          top: 52%;
          left: 50%;
          width: 2.5px;
          height: 9px;
          background: #ffffff;
          transform: translate(-50%, -50%);
          border-radius: 1px;
        }
      `}</style>
    </div>
  );
}
