import { AppShell } from "@/components/layout/AppShell";
import { ShippingListSkeleton } from "@/components/ui/skeleton";

export default function ShippingLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <ShippingListSkeleton />
    </AppShell>
  );
}
