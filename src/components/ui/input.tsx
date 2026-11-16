import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "type-ui-copy flex h-11 min-h-[44px] w-full min-w-0 rounded-lg border border-border/70 bg-background px-3.5 py-2.5 text-base text-foreground transition-all duration-[var(--motion-fast)]",
          "placeholder:text-muted-foreground/80",
          "hover:border-foreground/30",
          "focus:outline-none focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20",
          "aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20",
          "disabled:cursor-not-allowed disabled:bg-muted/40 disabled:opacity-60",
          "file:border-0 file:bg-transparent file:text-base file:font-semibold file:text-foreground",
          "dark:border-white/10 dark:bg-card dark:hover:border-white/20 dark:focus-visible:border-primary",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
