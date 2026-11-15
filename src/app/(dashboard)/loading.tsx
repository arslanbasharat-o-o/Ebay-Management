import { AppShell } from "@/components/layout/AppShell";
import { DashboardOverviewSkeleton } from "@/components/ui/skeleton";

export default function DashboardLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <DashboardOverviewSkeleton />
    </AppShell>
  );
}
