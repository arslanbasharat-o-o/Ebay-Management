"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 text-xs font-medium transition-colors",
  {
    variants: {
      variant: {
        default: "rounded-md bg-muted px-2 py-0.5 text-foreground font-normal",
        secondary: "text-muted-foreground font-normal",
        destructive: "text-destructive font-normal",
        outline: "text-muted-foreground font-normal",
        success: "text-success font-normal",
        warning: "text-warning font-normal",
        info: "text-info font-normal",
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
