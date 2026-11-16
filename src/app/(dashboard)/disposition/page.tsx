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
  TableStateRow,
} from "@/components/ui/table";
import { ArrowRight, AlertTriangle, CheckCircle } from "lucide-react";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import { formatDisplayValue } from "@/lib/ui/display-labels";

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
      if (!res.ok) throw new Error(json?.error || "Couldn't load the next steps list. Try again.");
      setQueue(Array.isArray(json?.data) ? json.data : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load disposition queue:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load the next steps list. Try again.",
      });
    }
  };

  React.useEffect(() => {
    fetchQueue();
  }, []);

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <div>
          <h1 className="type-page-title">Next steps</h1>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>
              Waiting for approval <span className="ml-1 font-mono text-sm font-normal text-muted-foreground">{loadError ? "—" : queue.length}</span>
            </CardTitle>
          </CardHeader>
          <Table caption="Returns waiting for a next step">
            <TableHeader>
              <TableRow>
                <TableHead>Return number</TableHead>
                <TableHead>eBay account</TableHead>
                <TableHead>Checked by</TableHead>
                <TableHead>Condition and suggested next step</TableHead>
                <TableHead>Approval</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={6} label="Loading returns for next steps" />
              ) : loadError ? (
                <TableStateRow colSpan={6}>
                  <div className="flex flex-col items-center gap-3">
                    <span role="alert" className="text-sm text-destructive">{loadError}</span>
                    <Button variant="outline" size="sm" onClick={fetchQueue}>Try again</Button>
                  </div>
                </TableStateRow>
              ) : queue.length === 0 ? (
                <TableStateRow colSpan={6} className="text-muted-foreground">
                  <CheckCircle aria-hidden="true" className="mx-auto mb-2 h-6 w-6 text-success" />
                  No returns are waiting for a next step. Complete inspections to route items into stock, return to buyer, or scrap.
                </TableStateRow>
              ) : (
                queue.map((rma) => {
                  const firstLine = rma.lineItems?.[0];
                  const insp = firstLine?.inspectionSessions?.[0];
                  return (
                    <TableRow key={rma.id}>
                      <TableCell className="font-mono text-sm font-medium tabular-nums">
                        {rma.rmaNumber}
                      </TableCell>
                      <TableCell>{rma.ebayAccount?.accountName || "eBay account"}</TableCell>
                      <TableCell className="text-sm">
                        {insp?.inspector?.email || "Team member"}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-0.5 text-xs">
                          <span className="font-medium text-foreground">
                            {insp?.appearanceGrade ? formatDisplayValue(insp.appearanceGrade) : "Not recorded"}
                          </span>
                          <span className="text-muted-foreground">
                            {insp?.recommendedDisposition ? formatDisplayValue(insp.recommendedDisposition) : "Not chosen"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {rma.canAdminSelfApprove ? (
                          <span className="text-sm font-medium text-success">Admin review available</span>
                        ) : rma.isViewerInspector ? (
                          <span className="flex items-center gap-2 text-sm font-medium text-destructive">
                            <AlertTriangle className="h-4 w-4" aria-hidden="true" /> Needs another reviewer
                          </span>
                        ) : (
                          <span className="text-sm font-medium text-success">
                            Ready for approval
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild size="sm" className="gap-1">
                          <Link href={`/disposition/${rma.id}`}>
                            Choose next step
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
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
