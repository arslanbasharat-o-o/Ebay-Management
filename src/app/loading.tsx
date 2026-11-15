import { PackageCheck } from "lucide-react";
import { PageSkeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <main className="min-h-screen bg-background px-3 py-8 text-foreground sm:px-6">
      <div className="mx-auto w-full max-w-[1680px] space-y-8">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <PackageCheck aria-hidden="true" className="h-5 w-5" />
          </span>
          <span className="text-sm font-semibold tracking-tight">eBay Management</span>
        </div>
        <div className="route-loading-track" aria-hidden="true" />
        <PageSkeleton label="Loading workspace" variant="dashboard" />
      </div>
    </main>
  );
}
