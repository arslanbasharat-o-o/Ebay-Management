"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error("Dashboard route error:", error);
  }, [error]);

  return (
    <AppShell>
      <section role="alert" className="mx-auto flex min-h-[45vh] max-w-xl flex-col items-center justify-center rounded-2xl border bg-card px-6 py-10 text-center">
        <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <AlertTriangle aria-hidden="true" className="h-5 w-5" />
        </span>
        <h1 className="type-state-title">We couldn&apos;t open this page</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your work is still here. Try loading this page again, or go back to the overview.
        </p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <Button onClick={reset}>Try again</Button>
          <Button asChild variant="outline">
            <Link href="/">Go to overview</Link>
          </Button>
        </div>
      </section>
    </AppShell>
  );
}
