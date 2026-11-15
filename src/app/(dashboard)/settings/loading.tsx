import { AppShell } from "@/components/layout/AppShell";
import { SettingsPageSkeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <SettingsPageSkeleton />
    </AppShell>
  );
}
