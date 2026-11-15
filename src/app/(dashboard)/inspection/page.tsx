"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { RmaStatusBadge } from "@/components/rma/RmaStatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
  TableStateRow,
} from "@/components/ui/table";
import { useBarcodeScanner } from "@/lib/scanner/barcode";
import { Barcode, ArrowRight, CheckCircle } from "lucide-react";
import { useUserPermission, useUserRole } from "@/components/layout/RoleContext";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { useStickyState } from "@/lib/ui/use-sticky-state";
import { formatWarehouseLocationLabel } from "@/lib/ui/display-labels";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface InspectionLocation {
  id: string;
  code: string;
  name: string;
  locationType: string;
}

export default function InspectionQueuePage() {
  const router = useRouter();
  const role = useUserRole();
  const canExecuteInspection = useUserPermission(PERMISSIONS.INSPECTION_EXECUTE);
  const [queue, setQueue] = React.useState<any[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = useStickyState("inspection.search", "");
  const [inspectionLocations, setInspectionLocations] = React.useState<InspectionLocation[]>([]);
  const [locationsLoadState, setLocationsLoadState] = React.useState<ResourceLoadState>({ status: "ready" });
  const locationsLoading = locationsLoadState.status === "loading";
  const locationsError = getResourceLoadError(locationsLoadState);
  const [selectedBays, setSelectedBays] = React.useState<Record<string, string>>({});
  const [assigningRmaId, setAssigningRmaId] = React.useState<string | null>(null);
  const [assignmentErrors, setAssignmentErrors] = React.useState<Record<string, string>>({});

  const fetchQueue = async () => {
    try {
      setLoadState({ status: "loading" });
      const res = await fetch("/api/inspection/queue");
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Couldn't load returns to check. Try again.");
      setQueue(Array.isArray(json?.data) ? json.data : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load inspection queue:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "Couldn't load returns to check. Try again.",
      });
    }
  };

  React.useEffect(() => {
    fetchQueue();
  }, []);

  React.useEffect(() => {
    if (!canExecuteInspection) return;
    let mounted = true;
    async function fetchInspectionLocations() {
      try {
        setLocationsLoadState({ status: "loading" });
        const response = await fetch("/api/locations");
        const json = await response.json().catch(() => null);
        if (!response.ok) throw new Error(json?.error || "Couldn't load work areas. Try again.");
        if (mounted) {
          setInspectionLocations(
            (json?.locations || []).filter((location: InspectionLocation) => location.locationType === "INSPECTION")
          );
          setLocationsLoadState({ status: "ready" });
        }
      } catch (error) {
        if (mounted) {
          setLocationsLoadState({
            status: "unavailable",
            message: error instanceof Error ? error.message : "Couldn't load work areas. Try again.",
          });
        }
      }
    }
    void fetchInspectionLocations();
    return () => {
      mounted = false;
    };
  }, [canExecuteInspection]);

  const handleAssignBay = async (rmaId: string) => {
    const locationId = selectedBays[rmaId];
    if (!locationId) {
      setAssignmentErrors((current) => ({ ...current, [rmaId]: "Choose a work area first." }));
      return;
    }

    try {
      setAssigningRmaId(rmaId);
      setAssignmentErrors((current) => ({ ...current, [rmaId]: "" }));
      const response = await fetch("/api/inspection/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaId, locationId }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.error || "Couldn't save this work area. Try again.");
      setSelectedBays((current) => ({ ...current, [rmaId]: "" }));
      await fetchQueue();
    } catch (error) {
      setAssignmentErrors((current) => ({
        ...current,
        [rmaId]: error instanceof Error ? error.message : "Couldn't save this work area. Try again.",
      }));
    } finally {
      setAssigningRmaId(null);
    }
  };

  // Keyboard wedge barcode scanner integration
  useBarcodeScanner({
    onScan: (classified) => {
      if (classified.type === "RMA_NUMBER") {
        const match = queue.find(
          (r) => (r.rmaNumber || "").toUpperCase() === classified.cleanedValue.toUpperCase()
        );
        if (match) {
          router.push(`/inspection/${match.rmaId || match.id}`);
        }
      }
    },
  });

  const filtered = queue.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (r.rmaNumber || "").toLowerCase().includes(q) ||
      (r.trackingNumber || "").toLowerCase().includes(q) ||
      (r.ebayAccountName || r.ebayAccount?.accountName || "").toLowerCase().includes(q)
    );
  });

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <div>
          <h1 className="type-page-title">Item checks</h1>
        </div>

        {/* Scan & Search Bar */}
        <Card className="border-primary/20 bg-primary/[0.03]">
          <CardContent className="flex flex-col items-stretch justify-between gap-4 p-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-primary">
                <Barcode aria-hidden="true" className="size-5" />
              </div>
              <div>
                <p className="text-sm font-medium">Find a return</p>
                <p className="text-xs text-muted-foreground">Scan a barcode or search the queue.</p>
              </div>
            </div>

            <div className="flex w-full gap-2 sm:w-auto">
              <Input
                aria-label="Search returns to check"
                placeholder="Return, account, or tracking"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full sm:w-64"
              />
            </div>
          </CardContent>
        </Card>

        {/* Queue Table */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span>Returns waiting for an item check ({loadError ? "—" : filtered.length})</span>
            </CardTitle>
          </CardHeader>
          <Table caption="Returns waiting for an item check">
            <TableHeader>
              <TableRow>
                <TableHead>Return number</TableHead>
                <TableHead>eBay account</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableSkeletonRows columns={6} label="Loading returns for item checks" />
              ) : loadError ? (
                <TableStateRow colSpan={6}>
                  <div className="flex flex-col items-center gap-3">
                    <span role="alert" className="text-sm text-destructive">{loadError}</span>
                    <Button variant="outline" size="sm" onClick={fetchQueue}>Try again</Button>
                  </div>
                </TableStateRow>
              ) : filtered.length === 0 ? (
                <TableStateRow colSpan={6} className="text-sm text-muted-foreground">
                  <CheckCircle aria-hidden="true" className="mx-auto mb-2 h-5 w-5 text-success" />
                  No returns need an item check.
                </TableStateRow>
              ) : (
                filtered.map((rma) => {
                  const targetId = rma.rmaId || rma.id;
                  return (
                    <TableRow key={targetId}>
                      <TableCell className="font-semibold font-mono text-primary">
                        {rma.rmaNumber}
                      </TableCell>
                      <TableCell>{rma.ebayAccountName || rma.ebayAccount?.accountName}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <span className="rounded-md bg-muted px-2 py-1 font-mono text-xs tabular-nums text-muted-foreground">
                          {rma.inspectedItemsCount ?? 0} / {rma.totalLineItems ?? rma.lineItems?.length ?? 0} checked
                        </span>
                      </TableCell>
                      <TableCell>
                        <RmaStatusBadge status={rma.status} />
                      </TableCell>
                      <TableCell>
                        <span className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
                          {String(rma.priority || "NORMAL").replaceAll("_", " ").toLowerCase().replace(/^./, (letter: string) => letter.toUpperCase())}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        {rma.inspectionLocationId == null ? (
                          canExecuteInspection ? (
                            <div className="ml-auto flex max-w-sm flex-col items-end gap-2">
                              <label htmlFor={`inspection-bay-${targetId}`} className="sr-only">
                                Work area for {rma.rmaNumber}
                              </label>
                              <div className="flex w-full gap-2">
                                <Select
                                  value={selectedBays[targetId] || ""}
                                  onValueChange={(locationId) => {
                                    setSelectedBays((current) => ({ ...current, [targetId]: locationId }));
                                    setAssignmentErrors((current) => ({ ...current, [targetId]: "" }));
                                  }}
                                  disabled={locationsLoading || !!locationsError || inspectionLocations.length === 0 || assigningRmaId === targetId}
                                >
                                  <SelectTrigger id={`inspection-bay-${targetId}`} aria-label={`Work area for ${rma.rmaNumber}`}>
                                    <SelectValue placeholder={locationsLoading ? "Loading areas…" : "Select area"} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {inspectionLocations.map((location) => (
                                      <SelectItem key={location.id} value={location.id}>
                                        {formatWarehouseLocationLabel(location)}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Button
                                  onClick={() => handleAssignBay(targetId)}
                                  disabled={!selectedBays[targetId] || locationsLoading || !!locationsError || assigningRmaId === targetId}
                                  isPending={assigningRmaId === targetId}
                                  loadingText="Saving…"
                                >
                                  Save area
                                </Button>
                              </div>
                              {(locationsError || assignmentErrors[targetId]) && (
                                <span role="alert" className="text-xs text-destructive">
                                  {locationsError || assignmentErrors[targetId]}
                                </span>
                              )}
                              {!locationsLoading && !locationsError && inspectionLocations.length === 0 && (
                                <span role="status" className="text-xs text-muted-foreground">No work areas available</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">Waiting for a work area</span>
                          )
                        ) : (
                          <Button asChild size="sm" className="gap-1">
                            <Link href={`/inspection/${targetId}`}>
                              {canExecuteInspection ? "Check items" : "View return"}
                              <ArrowRight className="h-3 w-3" aria-hidden="true" />
                            </Link>
                          </Button>
                        )}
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
