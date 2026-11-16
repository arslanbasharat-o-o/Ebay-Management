import { AppShell } from "@/components/layout/AppShell";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export default function LogsLoading() {
  return (
    <AppShell>
      <div className="route-loading-track mb-4" aria-hidden="true" />
      <div className="mx-auto w-full max-w-[1680px] space-y-6">
        <Skeleton className="h-8 w-48 rounded-lg" />
        <Card>
          <CardContent className="space-y-4 p-4">
            <Skeleton className="h-11 w-full rounded-lg" />
            <div className="space-y-2 pt-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-lg" />
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
