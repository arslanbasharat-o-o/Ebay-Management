import * as React from "react";
import { AlertTriangle, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface PageErrorStateProps {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  icon?: LucideIcon;
  tone?: "danger" | "neutral";
  role?: "alert" | "status";
  className?: string;
}

export function PageErrorState({
  title,
  description,
  actions,
  icon: Icon = AlertTriangle,
  tone = "danger",
  role = "alert",
  className,
}: PageErrorStateProps) {
  const danger = tone === "danger";

  return (
    <section
      role={role}
      className={cn(
        "page-entrance mx-auto flex min-h-[15rem] w-full max-w-xl flex-col items-center justify-center rounded-2xl border px-5 py-8 text-center sm:px-8 sm:py-10",
        danger ? "border-destructive/30 bg-card" : "border-border bg-card",
        className
      )}
    >
      <span
        className={cn(
          "mb-4 flex h-12 w-12 shrink-0 items-center justify-center rounded-full",
          danger ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"
        )}
      >
        <Icon aria-hidden="true" className="h-6 w-6" />
      </span>
      <h1 className="type-state-title max-w-[28ch] break-words text-balance">{title}</h1>
      {description && (
        <p className="mt-2 max-w-[52ch] break-words text-sm leading-6 text-muted-foreground">
          {description}
        </p>
      )}
      {actions && (
        <div className="mt-6 flex w-full flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
          {actions}
        </div>
      )}
    </section>
  );
}
