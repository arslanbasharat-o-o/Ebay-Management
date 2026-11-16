import * as React from "react";
import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export interface FormFieldProps extends React.HTMLAttributes<HTMLDivElement> {
  error?: string | null;
  hint?: string | null;
}

export function FormField({
  className,
  error,
  hint,
  children,
  ...props
}: FormFieldProps) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)} {...props}>
      {children}
      {error ? (
        <p
          role="alert"
          className="flex items-center gap-1.5 text-sm font-semibold text-destructive line-prose animate-in fade-in-0 duration-150"
        >
          <AlertCircle className="h-4 w-4 shrink-0 self-center" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p className="text-sm text-muted-foreground line-prose">{hint}</p>
      ) : null}
    </div>
  );
}

export interface FormLabelProps
  extends React.LabelHTMLAttributes<HTMLLabelElement> {
  required?: boolean;
}

export function FormLabel({
  className,
  required,
  children,
  ...props
}: FormLabelProps) {
  return (
    <label
      className={cn(
        "block text-base font-semibold leading-tight text-foreground select-none",
        className
      )}
      {...props}
    >
      {children}
      {required && (
        <span className="ml-1 text-destructive" aria-hidden="true">
          *
        </span>
      )}
    </label>
  );
}
