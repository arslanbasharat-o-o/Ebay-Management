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

export default function DispositionQueuePage() {
  const [queue, setQueue] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);

  const fetchQueue = async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/disposition/queue");
      if (res.ok) {
        const json = await res.json();
        setQueue(json.data || []);
      }
    } catch (e) {
      console.error("Failed to load disposition queue:", e);
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    fetchQueue();
  }, []);

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Disposition Approval Queue</h1>
          <p className="text-sm text-muted-foreground">
            Review multi-criteria inspection results and execute split channel allocations. Separation of duties prohibits inspectors from approving their own triage.
          </p>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base">
              Pending Disposition Approvals ({queue.length})
            </CardTitle>
            <Button variant="ghost" size="sm" onClick={fetchQueue}>
              <RefreshCw className="h-4 w-4" />
            </Button>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>RMA Number</TableHead>
                <TableHead>eBay Account</TableHead>
                <TableHead>Inspector</TableHead>
                <TableHead>Grade & Recommendation</TableHead>
                <TableHead>SoD Guard</TableHead>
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
              ) : queue.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    <CheckCircle className="h-6 w-6 mx-auto mb-2 text-emerald-500" />
                    All inspected returns have been approved. Queue is clear.
                  </TableCell>
                </TableRow>
              ) : (
                queue.map((rma) => {
                  const firstLine = rma.lineItems?.[0];
                  const insp = firstLine?.inspectionSessions?.[0];
                  return (
                    <TableRow key={rma.id} className="hover:bg-muted/50">
                      <TableCell className="font-semibold font-mono text-primary">
                        {rma.rmaNumber}
                      </TableCell>
                      <TableCell>{rma.ebayAccount?.accountName || "eBay Seller"}</TableCell>
                      <TableCell className="text-xs">
                        {insp?.inspector?.email || insp?.inspectorId || "Inspector"}
                      </TableCell>
                      <TableCell>
                        <span className="inline-block px-2 py-0.5 rounded text-xs bg-muted mr-1 font-semibold">
                          {insp?.appearanceGrade || "GRADED"}
                        </span>
                        <span className="inline-block px-2 py-0.5 rounded text-xs bg-primary/10 text-primary font-semibold">
                          {insp?.recommendedDisposition || "PENDING"}
                        </span>
                      </TableCell>
                      <TableCell>
                        {rma.isViewerInspector ? (
                          <span className="text-xs text-rose-600 font-semibold flex items-center gap-1">
                            <AlertTriangle className="h-3.5 w-3.5" /> Self-Inspection (Blocked)
                          </span>
                        ) : (
                          <span className="text-xs text-emerald-600 font-semibold">
                            Eligible to Approve
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Link href={`/disposition/${rma.id}`}>
                          <Button size="sm" className="gap-1">
                            Review Split
                            <ArrowRight className="h-3 w-3" />
                          </Button>
                        </Link>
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
