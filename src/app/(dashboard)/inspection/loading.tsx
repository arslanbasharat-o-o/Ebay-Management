import { AppShell } from "@/components/layout/AppShell";
import { InspectionQueueSkeleton } from "@/components/ui/skeleton";

export default function InspectionLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <InspectionQueueSkeleton />
    </AppShell>
  );
}
