import Link from "next/link";
import { SearchX } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { PageErrorState } from "@/components/ui/page-error-state";

export default function DashboardNotFound() {
  return (
    <AppShell>
      <PageErrorState
        className="my-6 max-w-2xl"
        tone="neutral"
        role="status"
        icon={SearchX}
        title="Record not found"
        description="It may have been removed, or you may not have access."
        actions={
          <Button asChild>
            <Link href="/">Go to overview</Link>
          </Button>
        }
      />
    </AppShell>
  );
}
