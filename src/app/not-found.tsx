import Link from "next/link";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageErrorState } from "@/components/ui/page-error-state";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10 text-foreground">
      <PageErrorState
        className="max-w-lg"
        tone="neutral"
        role="status"
        icon={SearchX}
        title="Page not found"
        description="Check the address or go to the overview."
        actions={
          <Button asChild>
            <Link href="/">Go to overview</Link>
          </Button>
        }
      />
    </main>
  );
}
