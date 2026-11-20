import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        className={cn(
          "type-ui-copy flex min-h-[80px] w-full min-w-0 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground shadow-2xs transition-colors duration-[var(--motion-fast)]",
          "placeholder:text-muted-foreground/70",
          "hover:border-foreground/40",
          "focus:outline-none focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20",
          "aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20",
          "disabled:cursor-not-allowed disabled:bg-muted/40 disabled:opacity-60",
          "dark:border-input dark:bg-card dark:hover:border-foreground/40 dark:focus-visible:border-primary",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";

export { Textarea };
