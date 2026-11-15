import { AppShell } from "@/components/layout/AppShell";
import { SearchPageSkeleton } from "@/components/ui/skeleton";

export default function SearchLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <SearchPageSkeleton />
    </AppShell>
  );
}
