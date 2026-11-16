"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold tracking-tight transition-colors [&>svg]:self-center [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border border-border/60 bg-muted text-foreground",
        secondary: "border border-border/50 bg-secondary/50 text-secondary-foreground",
        destructive: "border border-destructive/20 bg-destructive/10 text-destructive",
        outline: "border border-border/70 text-foreground",
        success: "border border-success/20 bg-success/10 text-success",
        warning: "border border-warning/20 bg-warning/10 text-warning",
        info: "border border-info/20 bg-info/10 text-info",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, children, ...props }: BadgeProps) {
  const isStatus =
    variant === "success" ||
    variant === "warning" ||
    variant === "info" ||
    variant === "destructive" ||
    variant === "secondary";

  const hasIconChild = React.Children.toArray(children).some(
    (child) => React.isValidElement(child)
  );

  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {isStatus && !hasIconChild && (
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            variant === "success" && "bg-success",
            variant === "warning" && "bg-warning",
            variant === "info" && "bg-info",
            variant === "destructive" && "bg-destructive",
            variant === "secondary" && "bg-muted-foreground"
          )}
          aria-hidden="true"
        />
      )}
      {children}
    </span>
  );
}

export { Badge, badgeVariants };
