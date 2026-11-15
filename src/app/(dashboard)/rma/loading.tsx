import { AppShell } from "@/components/layout/AppShell";
import { RmaTableSkeleton } from "@/components/ui/skeleton";

export default function RmaLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <RmaTableSkeleton />
    </AppShell>
  );
}
