import { AppShell } from "@/components/layout/AppShell";
import { RmaDetailSkeleton } from "@/components/ui/skeleton";

export default function RmaDetailLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <RmaDetailSkeleton />
    </AppShell>
  );
}
