"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import { RmaTimeline } from "@/components/rma/RmaTimeline";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  ArrowLeft,
  PackageCheck,
  FileText,
  ExternalLink,
  AlertTriangle,
  Clock,
  ShieldCheck,
} from "lucide-react";
import { format } from "date-fns";

export default function RmaDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const router = useRouter();

  const [rma, setRma] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);

  const fetchRma = React.useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/rma/${id}`);
      if (res.ok) {
        const json = await res.json();
        setRma(json.data);
      }
    } catch (e) {
      console.error("Failed to load RMA details:", e);
    } finally {
      setLoading(false);
    }
  }, [id]);

  React.useEffect(() => {
    if (id) fetchRma();
  }, [id, fetchRma]);

  if (loading || !rma) {
    return (
      <AppShell>
        <div className="p-8 text-center text-muted-foreground">Loading RMA details...</div>
      </AppShell>
    );
  }

  const isReceivable = [
    "ACCEPTED",
    "AWAITING_SHIPMENT",
    "IN_TRANSIT",
    "DELIVERED_AWAITING_PHYSICAL_RECEIPT",
  ].includes(rma.status);

  return (
    <AppShell>
      <div className="flex flex-col gap-6 max-w-6xl mx-auto pb-12">
        {/* Top Header / Actions */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Button variant="outline" size="icon" onClick={() => router.back()}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-bold font-mono tracking-tight">{rma.rmaNumber}</h1>
                <RmaStatusBadge status={rma.status} />
                {rma.duplicateWarningFlag && (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300">
                    <AlertTriangle className="h-3 w-3" />
                    Duplicate Tracking Flagged
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Created on {format(new Date(rma.createdAt), "MMMM d, yyyy HH:mm")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isReceivable && (
              <Link href={`/receiving/${rma.id}`}>
                <Button className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white">
                  <PackageCheck className="h-4 w-4" />
                  Receive Package at Dock
                </Button>
              </Link>
            )}
          </div>
        </div>

        {/* Overview Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Column 1 & 2: Return Details & Line Items */}
          <div className="md:col-span-2 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Return & Buyer Overview</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                <div>
                  <span className="text-xs text-muted-foreground block">eBay Seller Account</span>
                  <span className="font-medium">{rma.ebayAccount?.accountName || "—"}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Return Request ID</span>
                  <span className="font-mono font-medium">{rma.returnRequestId}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Order ID</span>
                  <span className="font-mono">{rma.orderId}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Buyer Username</span>
                  <span className="font-medium">{rma.buyerUsername}</span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Carrier & Tracking</span>
                  <span className="font-mono">
                    {rma.carrier || "—"}: {rma.trackingNumber || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">Return Reason</span>
                  <span>{rma.reasonCategory}</span>
                </div>
              </CardContent>
            </Card>

            {/* Line Items Table */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Expected Product Lines ({rma.lineItems?.length || 0})</CardTitle>
              </CardHeader>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">#</TableHead>
                    <TableHead>SKU</TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-center">Expected</TableHead>
                    <TableHead className="text-center">Received</TableHead>
                    <TableHead>Serial / IMEI</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rma.lineItems?.map((line: any) => (
                    <TableRow key={line.id}>
                      <TableCell className="font-mono text-xs">{line.lineNumber}</TableCell>
                      <TableCell className="font-mono font-semibold text-xs">{line.sku}</TableCell>
                      <TableCell className="text-xs">{line.title}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{line.category}</TableCell>
                      <TableCell className="text-center font-semibold">{line.expectedQuantity}</TableCell>
                      <TableCell className="text-center">
                        <span
                          className={`font-semibold ${
                            line.receivedQuantity >= line.expectedQuantity
                              ? "text-emerald-600"
                              : line.receivedQuantity > 0
                              ? "text-amber-600"
                              : "text-muted-foreground"
                          }`}
                        >
                          {line.receivedQuantity}
                        </span>
                      </TableCell>
                      <TableCell>
                        {line.isSerialized ? (
                          <span className="text-xs px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                            Serialized
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Non-serialized</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>

            {/* Inbound Shipping Labels & Document Attachments */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <FileText className="h-4 w-4" />
                  Label & Document Attachments
                </CardTitle>
              </CardHeader>
              <CardContent>
                {!rma.attachments || rma.attachments.length === 0 ? (
                  <div className="text-sm text-muted-foreground py-4 text-center">
                    No label attachments found for this return.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {rma.attachments.map((att: any) => (
                      <div
                        key={att.id}
                        className="p-3 border rounded-md flex items-center justify-between bg-muted/20"
                      >
                        <div className="flex items-center gap-2">
                          <FileText className="h-5 w-5 text-primary" />
                          <div>
                            <div className="text-sm font-medium">{att.fileName}</div>
                            <div className="text-xs text-muted-foreground">
                              {att.category} • {(att.fileSizeBytes / 1024).toFixed(0)} KB
                            </div>
                          </div>
                        </div>
                        {att.viewUrl ? (
                          <a
                            href={att.viewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                          >
                            <span>View / Download</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-xs text-muted-foreground">Private S3 Key</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Column 3: Status History & Timeline */}
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Clock className="h-4 w-4" />
                  12-State Lifecycle Timeline
                </CardTitle>
              </CardHeader>
              <CardContent>
                <RmaTimeline history={rma.statusHistory || []} />
              </CardContent>
            </Card>

            {/* Receiving Sessions Summary */}
            {rma.receivingSessions && rma.receivingSessions.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-indigo-600" />
                    Physical Receiving Sessions
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {rma.receivingSessions.map((sess: any) => (
                    <div key={sess.id} className="p-3 border rounded-md bg-indigo-50/50 dark:bg-indigo-950/20 text-xs space-y-1">
                      <div className="font-semibold text-sm flex items-center justify-between">
                        <span>Dock Intake: {sess.receivingLocation?.code || "Dock"}</span>
                        <span className="text-[11px] font-normal text-muted-foreground">
                          {format(new Date(sess.createdAt), "MMM d, HH:mm")}
                        </span>
                      </div>
                      <div>
                        Condition: <span className="font-semibold">{sess.packageCondition}</span> ({sess.packageCount} pkg)
                      </div>
                      <div>
                        Received By: <span className="font-medium">{sess.receivedByUser?.name || "Dock Operator"}</span>
                      </div>
                      {sess.receivingNotes && <div className="italic text-muted-foreground">{sess.receivingNotes}</div>}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
