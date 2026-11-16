"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Search,
  RotateCcw,
  Truck,
  Boxes,
  Building2,
  FileText,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Filter,
} from "lucide-react";
import type { SearchHit, SearchEntityType, SearchIdentifierType } from "@/lib/search/service";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { SearchPageSkeleton, TableSkeletonRows } from "@/components/ui/skeleton";
import { formatDisplayValue, formatIdentifierLabel } from "@/lib/ui/display-labels";

function getEntityIcon(type: SearchEntityType) {
  switch (type) {
    case "RMA":
      return <RotateCcw className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
    case "SHIPMENT":
      return <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
    case "INVENTORY_UNIT":
      return <Boxes className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
    case "DISPOSITION":
      return <Building2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
    default:
      return <FileText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
  }
}

function getIdentifierBadge(type: SearchIdentifierType) {
  return (
    <span className="inline-flex items-center rounded border bg-muted/50 px-2 py-1 text-xs font-medium text-secondary-foreground">
      {formatIdentifierLabel(type)}
    </span>
  );
}

function formatStatus(status: string) {
  return formatDisplayValue(status);
}

function parsePage(value: string | null): number {
  const parsed = Number.parseInt(value || "1", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

function SearchContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const initialQuery = searchParams.get("q") || "";
  const initialType = (searchParams.get("type") || "ALL").toUpperCase() as SearchEntityType | "ALL";
  const initialPage = parsePage(searchParams.get("page"));

  const [query, setQuery] = React.useState(initialQuery);
  const [activeType, setActiveType] = React.useState<SearchEntityType | "ALL">(initialType);
  const [page, setPage] = React.useState(initialPage);
  const [hits, setHits] = React.useState<SearchHit[]>([]);
  const [totalHits, setTotalHits] = React.useState(0);
  const [totalPages, setTotalPages] = React.useState(1);
  const [searchState, setSearchState] = React.useState<ResourceLoadState>({ status: "idle" });
  const loading = searchState.status === "loading";
  const searchError = getResourceLoadError(searchState);
  const requestId = React.useRef(0);
  const abortControllerRef = React.useRef<AbortController | null>(null);

  const performSearch = React.useCallback(
    async (q: string, t: SearchEntityType | "ALL", p: number) => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const currentRequestId = ++requestId.current;

      if (!q.trim()) {
        setHits([]);
        setTotalHits(0);
        setTotalPages(1);
        setSearchState({ status: "idle" });
        return;
      }

      setSearchState({ status: "loading" });
      try {
        const params = new URLSearchParams();
        params.set("q", q.trim());
        if (t !== "ALL") params.set("type", t);
        params.set("page", String(p));
        params.set("limit", "20");

        const res = await fetch(`/api/search?${params.toString()}`, {
          signal: controller.signal,
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error || "Couldn't complete the search. Try again.");
        if (currentRequestId !== requestId.current || controller.signal.aborted) return;
        setHits(Array.isArray(json?.hits) ? json.hits : []);
        setTotalHits(json?.totalHits || 0);
        setTotalPages(json?.totalPages || 1);
        if (json?.page && json.page !== p) setPage(json.page);
        setSearchState({ status: "ready" });
      } catch (err: any) {
        if (err?.name === "AbortError" || controller.signal.aborted) return;
        console.error("Search fetch error:", err);
        if (currentRequestId !== requestId.current) return;
        setHits([]);
        setTotalHits(0);
        setTotalPages(1);
        setSearchState({
          status: "unavailable",
          message: err instanceof Error ? err.message : "Couldn't complete the search. Try again.",
        });
      }
    },
    []
  );

  // Sync with URL query on mount and change
  React.useEffect(() => {
    const q = searchParams.get("q") || "";
    const t = ((searchParams.get("type") || "ALL").toUpperCase()) as SearchEntityType | "ALL";
    const p = parsePage(searchParams.get("page"));

    setQuery(q);
    setActiveType(t);
    setPage(p);
    performSearch(q, t, p);
  }, [searchParams, performSearch]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (activeType !== "ALL") params.set("type", activeType);
    params.set("page", "1");
    router.push(`/search?${params.toString()}`);
  };

  const handleTypeChange = (type: SearchEntityType | "ALL") => {
    setActiveType(type);
    setPage(1);
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (type !== "ALL") params.set("type", type);
    params.set("page", "1");
    router.push(`/search?${params.toString()}`);
  };

  const handlePageChange = (newPage: number) => {
    setPage(newPage);
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (activeType !== "ALL") params.set("type", activeType);
    params.set("page", String(newPage));
    router.push(`/search?${params.toString()}`);
  };

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-[1680px] flex-col gap-6">
        <div>
          <h1 className="type-page-title">Search</h1>
        </div>

        {/* Search Bar Input */}
        <form onSubmit={handleSearchSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Return, order, item, tracking, or serial"
              className="pl-9 h-11 text-base"
              autoFocus
            />
          </div>
          <Button type="submit" className="h-11 px-6 font-medium">
            Search
          </Button>
        </form>

        {/* Entity Type Filter Tabs */}
        <div className="flex items-center gap-2 border-b pb-2 text-sm overflow-x-auto">
          <Filter className="h-4 w-4 text-muted-foreground mr-1" aria-hidden="true" />
          {[
            { id: "ALL", label: "All results" },
            { id: "RMA", label: "Returns" },
            { id: "SHIPMENT", label: "Shipments" },
            { id: "INVENTORY", label: "Stock" },
          ].map((tab) => (
            <Button
              type="button"
              key={tab.id}
              onClick={() => handleTypeChange(tab.id as SearchEntityType | "ALL")}
              aria-pressed={activeType === tab.id}
              variant="ghost"
              className={`motion-tab h-auto shrink-0 rounded-md px-3 py-2 text-sm font-medium ${
                activeType === tab.id
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {tab.label}
            </Button>
          ))}
        </div>

        {/* Results Section */}
        <Card>
          <CardHeader className="flex flex-col items-start gap-2 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="min-w-0">
              {loading ? (
                "Searching…"
              ) : query.trim() ? (
                <span className="break-words">
                  Found <span className="font-mono font-medium tabular-nums text-primary">{totalHits}</span> results for{" "}
                  <span className="break-all rounded bg-muted px-2 py-1 font-mono text-xs">&ldquo;{query}&rdquo;</span>
                </span>
              ) : (
                "Search results"
              )}
            </CardTitle>
            {totalHits > 0 && (
              <span className="text-xs text-muted-foreground">
                Page {page} of {totalPages}
              </span>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <Table caption="Search results loading">
                <TableHeader>
                  <TableRow>
                    <TableHead>Type</TableHead>
                    <TableHead>Identifier</TableHead>
                    <TableHead>Details</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableSkeletonRows columns={6} rows={6} label="Searching records" />
                </TableBody>
              </Table>
            ) : searchError ? (
              <div role="alert" className="flex flex-col items-center gap-3 p-12 text-center text-sm text-destructive">
                <p>{searchError}</p>
                <Button variant="outline" size="sm" onClick={() => performSearch(query, activeType, page)} isPending={loading}>
                  Try again
                </Button>
              </div>
            ) : !query.trim() ? (
              <div className="p-12 text-center">
                <Search className="mx-auto mb-2 h-8 w-8 text-muted-foreground opacity-50" aria-hidden="true" />
                <p className="text-sm font-medium">Search by eBay item number, return or order number, item code, serial number, or tracking number.</p>
              </div>
            ) : hits.length === 0 ? (
              <div className="p-12 text-center text-sm text-muted-foreground">
                <Search className="h-8 w-8 mx-auto mb-2 opacity-50" aria-hidden="true" />
                <p>Nothing matched your search. Try searching by return ID, tracking number, item code, or serial number.</p>
              </div>
            ) : (
              <Table caption="Search results">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[140px]">Type</TableHead>
                      <TableHead className="w-[180px]">Number</TableHead>
                      <TableHead>Details</TableHead>
                      <TableHead className="w-[140px]">Account and status</TableHead>
                      <TableHead className="w-[80px] text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {hits.map((hit) => (
                      <TableRow key={`${hit.entityType}:${hit.id}:${hit.identifierType}`}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {getEntityIcon(hit.entityType)}
                            {getIdentifierBadge(hit.identifierType)}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-medium tabular-nums">
                          {hit.matchedValue}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-0.5">
                            <span className="font-medium text-sm">{hit.title}</span>
                            <span className="text-xs text-muted-foreground">{hit.subtitle}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-1 items-start">
                            {hit.accountName && (
                              <Badge variant="outline" className="text-xs font-normal">
                                {hit.accountName}
                              </Badge>
                            )}
                            <Badge variant="secondary" className="text-xs font-mono font-normal">
                              {formatStatus(hit.status)}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button asChild variant="ghost" size="sm" className="h-8 px-2">
                            <Link href={hit.url} aria-label={`Open ${hit.title}`}>
                              <ExternalLink className="h-4 w-4" aria-hidden="true" />
                            </Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
              </Table>
            )}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex flex-col gap-3 border-t p-4 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-xs text-muted-foreground">
                  Showing {(page - 1) * 20 + 1}–{Math.min(page * 20, totalHits)} of {totalHits} results
                </span>
                <div className="flex w-full justify-between gap-2 sm:w-auto sm:justify-start">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => handlePageChange(page - 1)}
                  >
                    <ChevronLeft className="h-4 w-4 mr-1" aria-hidden="true" /> Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => handlePageChange(page + 1)}
                  >
                    Next <ChevronRight className="h-4 w-4 ml-1" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

export default function GlobalSearchPage() {
  return (
    <React.Suspense fallback={<AppShell><SearchPageSkeleton /></AppShell>}>
      <SearchContent />
    </React.Suspense>
  );
}
