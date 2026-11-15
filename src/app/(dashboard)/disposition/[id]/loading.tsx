import { AppShell } from "@/components/layout/AppShell";
import { DispositionDetailSkeleton } from "@/components/ui/skeleton";

export default function DispositionDetailLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <DispositionDetailSkeleton />
    </AppShell>
  );
}
