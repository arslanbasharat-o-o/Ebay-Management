import { AppShell } from "@/components/layout/AppShell";
import { DispositionQueueSkeleton } from "@/components/ui/skeleton";

export default function DispositionLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <DispositionQueueSkeleton />
    </AppShell>
  );
}
