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
          "type-ui-copy flex h-9 w-full min-w-0 rounded-lg border border-input bg-card px-3 py-1.5 text-xs sm:text-sm text-foreground shadow-2xs transition-colors duration-[var(--motion-fast)]",
          "placeholder:text-muted-foreground/70",
          "hover:border-foreground/40",
          "focus:outline-none focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20",
          "aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20",
          "disabled:cursor-not-allowed disabled:bg-muted/40 disabled:opacity-60",
          type === "file"
            ? "file:mr-4 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-primary/10 file:text-primary hover:file:bg-primary/20 cursor-pointer text-muted-foreground text-xs file:transition-colors"
            : "file:border-0 file:bg-transparent file:text-xs sm:text-sm file:font-semibold file:text-foreground",
          "dark:border-input dark:bg-card dark:hover:border-foreground/40 dark:focus-visible:border-primary",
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
