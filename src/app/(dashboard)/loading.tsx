import { AppShell } from "@/components/layout/AppShell";
import { PageSkeleton } from "@/components/ui/skeleton";

export default function DashboardLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <PageSkeleton label="Loading workspace" variant="dashboard" />
    </AppShell>
  );
}
