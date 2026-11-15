import { AppShell } from "@/components/layout/AppShell";
import { RmaNewSkeleton } from "@/components/ui/skeleton";

export default function RmaNewLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <RmaNewSkeleton />
    </AppShell>
  );
}
