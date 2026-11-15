import { AppShell } from "@/components/layout/AppShell";
import { InventoryPageSkeleton } from "@/components/ui/skeleton";

export default function InventoryLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <InventoryPageSkeleton />
    </AppShell>
  );
}
