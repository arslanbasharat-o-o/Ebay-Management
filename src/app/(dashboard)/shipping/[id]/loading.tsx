import { AppShell } from "@/components/layout/AppShell";
import { ShippingDetailSkeleton } from "@/components/ui/skeleton";

export default function ShippingDetailLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <ShippingDetailSkeleton />
    </AppShell>
  );
}
