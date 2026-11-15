import { AppShell } from "@/components/layout/AppShell";
import { AccountsPageSkeleton } from "@/components/ui/skeleton";

export default function AccountsLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <AccountsPageSkeleton />
    </AppShell>
  );
}
