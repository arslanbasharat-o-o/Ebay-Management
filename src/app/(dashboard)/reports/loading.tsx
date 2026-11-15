import { AppShell } from "@/components/layout/AppShell";
import { ReportsPageSkeleton } from "@/components/ui/skeleton";

export default function ReportsLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <ReportsPageSkeleton />
    </AppShell>
  );
}
