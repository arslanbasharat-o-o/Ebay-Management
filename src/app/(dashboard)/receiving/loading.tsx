import { AppShell } from "@/components/layout/AppShell";
import { ReceivingQueueSkeleton } from "@/components/ui/skeleton";

export default function ReceivingLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <ReceivingQueueSkeleton />
    </AppShell>
  );
}
