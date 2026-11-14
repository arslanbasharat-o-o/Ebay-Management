import Link from "next/link";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10 text-foreground">
      <section className="w-full max-w-lg rounded-2xl border bg-card p-6 text-center sm:p-8">
        <SearchX aria-hidden="true" className="mx-auto mb-4 h-8 w-8 text-muted-foreground" />
        <h1 className="type-state-title">We couldn&apos;t find that page</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The address may have changed, or the page may no longer be available.
        </p>
        <Button asChild className="mt-6">
          <Link href="/">Go to overview</Link>
        </Button>
      </section>
    </main>
  );
}
