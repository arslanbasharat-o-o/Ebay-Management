"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { ArrowRight, RefreshCw, AlertTriangle, CheckCircle } from "lucide-react";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";

function formatDisplayText(value: string) {
  const label = value.replace(/_/g, " ").toLowerCase();
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export default function DispositionQueuePage() {
  const [queue, setQueue] = React.useState<any[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);

  const fetchQueue = async () => {
    try {
      setLoadState({ status: "loading" });
      const res = await fetch("/api/disposition/queue");
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "We couldn't load the disposition queue. Please try again.");
      setQueue(Array.isArray(json?.data) ? json.data : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load disposition queue:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "We couldn't load the disposition queue. Please try again.",
      });
    }
  };

  React.useEffect(() => {
    fetchQueue();
  }, []);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">Disposition review</h1>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base font-medium">
              Pending approvals <span className="ml-1 font-mono text-sm font-normal text-muted-foreground">{loadError ? "—" : queue.length}</span>
            </CardTitle>
            <Button variant="ghost" size="icon" aria-label="Refresh queue" onClick={fetchQueue}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Return number</TableHead>
                <TableHead>eBay account</TableHead>
                <TableHead>Inspector</TableHead>
                <TableHead>Condition and recommendation</TableHead>
                <TableHead>Approval status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    Loading disposition queue...
                  </TableCell>
                </TableRow>
              ) : loadError ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <span role="alert" className="text-sm text-destructive">{loadError}</span>
                      <Button variant="outline" size="sm" onClick={fetchQueue}>Try again</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ) : queue.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    <CheckCircle className="mx-auto mb-2 h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                    All inspected returns have been approved. Queue is clear.
                  </TableCell>
                </TableRow>
              ) : (
                queue.map((rma) => {
                  const firstLine = rma.lineItems?.[0];
                  const insp = firstLine?.inspectionSessions?.[0];
                  return (
                    <TableRow key={rma.id} className="hover:bg-muted/50">
                      <TableCell className="font-mono text-sm font-medium tabular-nums">
                        {rma.rmaNumber}
                      </TableCell>
                      <TableCell>{rma.ebayAccount?.accountName || "eBay Seller"}</TableCell>
                      <TableCell className="text-sm">
                        {insp?.inspector?.email || insp?.inspectorId || "Inspector"}
                      </TableCell>
                      <TableCell>
                        <span className="inline-block px-2 py-0.5 rounded text-xs bg-muted mr-1 font-semibold">
                          {insp?.appearanceGrade || "Not recorded"}
                        </span>
                        <span className="inline-block px-2 py-0.5 rounded text-xs bg-primary/10 text-primary font-semibold">
                          {insp?.recommendedDisposition ? formatDisplayText(insp.recommendedDisposition) : "Pending"}
                        </span>
                      </TableCell>
                      <TableCell>
                        {rma.isViewerInspector ? (
                          <span className="flex items-center gap-2 text-sm font-medium text-destructive">
                            <AlertTriangle className="h-4 w-4" /> Self-inspection blocked
                          </span>
                        ) : (
                          <span className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
                            Eligible to approve
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild size="sm" className="gap-1">
                          <Link href={`/disposition/${rma.id}`}>
                            Review allocation
                            <ArrowRight className="h-3 w-3" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </Card>
      </div>
    </AppShell>
  );
}
