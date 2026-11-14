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
} from "@/components/ui/table";
import { useBarcodeScanner } from "@/lib/scanner/barcode";
import { Barcode, ArrowRight, RefreshCw, CheckCircle } from "lucide-react";
import { useUserRole } from "@/components/layout/RoleContext";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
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
  const canExecuteInspection = role ? hasPermission(role, PERMISSIONS.INSPECTION_EXECUTE) : false;
  const [queue, setQueue] = React.useState<any[]>([]);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const loading = loadState.status === "loading";
  const loadError = getResourceLoadError(loadState);
  const [search, setSearch] = React.useState("");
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
      if (!res.ok) throw new Error(json?.error || "We couldn't load the inspection queue. Please try again.");
      setQueue(Array.isArray(json?.data) ? json.data : []);
      setLoadState({ status: "ready" });
    } catch (e) {
      console.error("Failed to load inspection queue:", e);
      setLoadState({
        status: "unavailable",
        message: e instanceof Error ? e.message : "We couldn't load the inspection queue. Please try again.",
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
        if (!response.ok) throw new Error(json?.error || "We couldn't load inspection bays. Please try again.");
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
            message: error instanceof Error ? error.message : "We couldn't load inspection bays. Please try again.",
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
      setAssignmentErrors((current) => ({ ...current, [rmaId]: "Select an inspection bay first." }));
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
      if (!response.ok) throw new Error(json?.error || "We couldn't assign this inspection bay. Please try again.");
      setSelectedBays((current) => ({ ...current, [rmaId]: "" }));
      await fetchQueue();
    } catch (error) {
      setAssignmentErrors((current) => ({
        ...current,
        [rmaId]: error instanceof Error ? error.message : "We couldn't assign this inspection bay. Please try again.",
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
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">Inspection</h1>
        </div>

        {/* Scan & Search Bar */}
        <Card className="border-primary/20 bg-primary/[0.03]">
          <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md border border-border bg-background text-primary">
                <Barcode className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-medium">Find an item</div>
              </div>
            </div>

            <div className="flex gap-2 w-full md:w-auto">
              <Input
                aria-label="Search inspection queue"
                placeholder="RMA, account, or tracking"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full md:w-64"
              />
              <Button variant="ghost" size="sm" onClick={fetchQueue} aria-label="Refresh inspection queue">
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Queue Table */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-medium flex items-center justify-between">
              <span>Ready for inspection ({loadError ? "—" : filtered.length})</span>
            </CardTitle>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>RMA number</TableHead>
                <TableHead>eBay account</TableHead>
                <TableHead>Line items</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    Loading the inspection queue…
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
              ) : filtered.length === 0 ? (
                <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    <CheckCircle className="mx-auto mb-2 h-5 w-5 text-emerald-600" />
                    No items are waiting for inspection.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((rma) => {
                  const targetId = rma.rmaId || rma.id;
                  return (
                    <TableRow key={targetId} className="hover:bg-muted/50">
                      <TableCell className="font-semibold font-mono text-primary">
                        {rma.rmaNumber}
                      </TableCell>
                      <TableCell>{rma.ebayAccountName || rma.ebayAccount?.accountName}</TableCell>
                      <TableCell>
                          <span className="rounded-md bg-muted px-2 py-1 font-mono text-xs tabular-nums text-muted-foreground">
                          {rma.inspectedItemsCount ?? 0} / {rma.totalLineItems ?? rma.lineItems?.length ?? 0} inspected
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
                                Inspection bay for {rma.rmaNumber}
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
                                  <SelectTrigger id={`inspection-bay-${targetId}`} aria-label={`Inspection bay for ${rma.rmaNumber}`}>
                                    <SelectValue placeholder={locationsLoading ? "Loading bays…" : "Select bay"} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {inspectionLocations.map((location) => (
                                      <SelectItem key={location.id} value={location.id}>
                                        {location.code} — {location.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Button
                                  size="sm"
                                  onClick={() => handleAssignBay(targetId)}
                                  disabled={!selectedBays[targetId] || locationsLoading || !!locationsError || assigningRmaId === targetId}
                                >
                                  {assigningRmaId === targetId ? "Assigning…" : "Assign bay"}
                                </Button>
                              </div>
                              {(locationsError || assignmentErrors[targetId]) && (
                                <span role="alert" className="text-xs text-destructive">
                                  {locationsError || assignmentErrors[targetId]}
                                </span>
                              )}
                              {!locationsLoading && !locationsError && inspectionLocations.length === 0 && (
                                <span role="status" className="text-xs text-muted-foreground">No inspection bays to assign</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">Awaiting bay assignment</span>
                          )
                        ) : (
                          <Button asChild size="sm" className="gap-1">
                            <Link href={`/inspection/${targetId}`}>
                              {canExecuteInspection ? "Inspect" : "View details"}
                              <ArrowRight className="h-3 w-3" />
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
