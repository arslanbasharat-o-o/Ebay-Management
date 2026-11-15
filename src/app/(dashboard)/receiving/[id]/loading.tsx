import { AppShell } from "@/components/layout/AppShell";
import { ReceivingWorkstationSkeleton } from "@/components/ui/skeleton";

export default function ReceivingWorkstationLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <ReceivingWorkstationSkeleton />
    </AppShell>
  );
}
