import { AppShell } from "@/components/layout/AppShell";
import { NotificationsPageSkeleton } from "@/components/ui/skeleton";

export default function NotificationsLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <NotificationsPageSkeleton />
    </AppShell>
  );
}
