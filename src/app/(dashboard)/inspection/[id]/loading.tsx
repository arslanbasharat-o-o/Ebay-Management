import { AppShell } from "@/components/layout/AppShell";
import { InspectionDetailSkeleton } from "@/components/ui/skeleton";

export default function InspectionDetailLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <InspectionDetailSkeleton />
    </AppShell>
  );
}
