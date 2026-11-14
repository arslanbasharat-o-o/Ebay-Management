import { AppShell } from "@/components/layout/AppShell";
import { PageSkeleton } from "@/components/ui/skeleton";

export default function DashboardLoading() {
  return (
    <AppShell>
      <PageSkeleton label="Loading workspace" variant="dashboard" />
    </AppShell>
  );
}
