import Link from "next/link";
import { SearchX } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";

export default function DashboardNotFound() {
  return (
    <AppShell>
      <section className="mx-auto flex min-h-[45vh] max-w-xl flex-col items-center justify-center rounded-2xl border bg-card px-6 py-10 text-center">
        <SearchX aria-hidden="true" className="mb-4 h-8 w-8 text-muted-foreground" />
        <h1 className="type-state-title">We couldn&apos;t find that record</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          It may have been removed, or your account may not have access to it.
        </p>
        <Button asChild className="mt-6">
          <Link href="/">Go to overview</Link>
        </Button>
      </section>
    </AppShell>
  );
}
