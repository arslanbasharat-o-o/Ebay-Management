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

function getEntityIcon(type: SearchEntityType) {
  switch (type) {
    case "RMA":
      return <RotateCcw className="h-4 w-4 text-blue-500" />;
    case "SHIPMENT":
      return <Truck className="h-4 w-4 text-emerald-500" />;
    case "INVENTORY_UNIT":
      return <Boxes className="h-4 w-4 text-purple-500" />;
    case "VENDOR":
    case "DISPOSITION":
      return <Building2 className="h-4 w-4 text-amber-500" />;
    default:
      return <FileText className="h-4 w-4 text-muted-foreground" />;
  }
}

function getIdentifierBadge(type: SearchIdentifierType) {
  const map: Record<SearchIdentifierType, { label: string; color: string }> = {
    RMA_NUMBER: { label: "RMA #", color: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300" },
    RETURN_ID: { label: "eBay Return ID", color: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300" },
    ORDER_ID: { label: "eBay Order ID", color: "bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300" },
    ITEM_ID: { label: "eBay Item ID", color: "bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300" },
    SKU: { label: "SKU", color: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300" },
    INBOUND_TRACKING: { label: "Inbound Tracking", color: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300" },
    OUTBOUND_TRACKING: { label: "Outbound Tracking", color: "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-300" },
    IMEI: { label: "15-Digit IMEI", color: "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300" },
    SERIAL: { label: "Serial Number", color: "bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-300" },
    SHIPMENT_NUMBER: { label: "Shipment #", color: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300" },
    VENDOR_RMA: { label: "Vendor RMA", color: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300" },
    VENDOR_NAME: { label: "Vendor", color: "bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-300" },
  };

  const item = map[type] || { label: type, color: "bg-muted text-muted-foreground" };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold tracking-wide ${item.color}`}>
      {item.label}
    </span>
  );
}

function SearchContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const initialQuery = searchParams.get("q") || "";
  const initialType = (searchParams.get("type") || "ALL").toUpperCase() as SearchEntityType | "ALL";
  const initialPage = parseInt(searchParams.get("page") || "1", 10);

  const [query, setQuery] = React.useState(initialQuery);
  const [activeType, setActiveType] = React.useState<SearchEntityType | "ALL">(initialType);
  const [page, setPage] = React.useState(initialPage);
  const [hits, setHits] = React.useState<SearchHit[]>([]);
  const [totalHits, setTotalHits] = React.useState(0);
  const [totalPages, setTotalPages] = React.useState(1);
  const [loading, setLoading] = React.useState(false);

  const performSearch = React.useCallback(
    async (q: string, t: SearchEntityType | "ALL", p: number) => {
      if (!q.trim()) {
        setHits([]);
        setTotalHits(0);
        setTotalPages(1);
        return;
      }

      setLoading(true);
      try {
        const params = new URLSearchParams();
        params.set("q", q.trim());
        if (t !== "ALL") params.set("type", t);
        params.set("page", String(p));
        params.set("limit", "20");

        const res = await fetch(`/api/search?${params.toString()}`);
        if (res.ok) {
          const json = await res.json();
          setHits(json.hits || []);
          setTotalHits(json.totalHits || 0);
          setTotalPages(json.totalPages || 1);
        }
      } catch (err) {
        console.error("Search fetch error:", err);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Sync with URL query on mount and change
  React.useEffect(() => {
    const q = searchParams.get("q") || "";
    const t = ((searchParams.get("type") || "ALL").toUpperCase()) as SearchEntityType | "ALL";
    const p = parseInt(searchParams.get("page") || "1", 10);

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
      <div className="flex flex-col gap-6 max-w-6xl mx-auto">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Global Indexed Search</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Fast indexed search across all 9 operational identifiers: RMA #, eBay Return ID, eBay Order ID, eBay Item ID, SKU, Tracking, IMEI, Serial, Shipment #, & Vendor RMAs.
          </p>
        </div>

        {/* Search Bar Input */}
        <form onSubmit={handleSearchSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by RMA, Order ID, Item ID, SKU, Inbound/Outbound Tracking, IMEI (15 digits), Serial, Shipment..."
              className="pl-9 h-11 text-base"
              autoFocus
            />
          </div>
          <Button type="submit" className="h-11 px-6 font-semibold">
            Search
          </Button>
        </form>

        {/* Entity Type Filter Tabs */}
        <div className="flex items-center gap-1.5 border-b pb-2 text-sm overflow-x-auto">
          <Filter className="h-4 w-4 text-muted-foreground mr-1" />
          {[
            { id: "ALL", label: "All Records" },
            { id: "RMA", label: "RMAs & Return Items" },
            { id: "SHIPMENT", label: "Shipments & Dispatches" },
            { id: "INVENTORY", label: "Serialized Units & SKUs" },
            { id: "VENDOR", label: "Vendors & Vendor RMAs" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => handleTypeChange(tab.id as SearchEntityType | "ALL")}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                activeType === tab.id
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Results Section */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-base font-semibold">
              {loading ? (
                "Searching records..."
              ) : query.trim() ? (
                <span>
                  Found <span className="text-primary font-bold">{totalHits}</span> matching records for{" "}
                  <span className="font-mono text-xs bg-muted px-2 py-0.5 rounded">&ldquo;{query}&rdquo;</span>
                </span>
              ) : (
                "Enter an identifier above to search"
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
              <div className="p-8 text-center text-sm text-muted-foreground">
                Searching across PostgreSQL indexed tables...
              </div>
            ) : hits.length === 0 ? (
              <div className="p-12 text-center">
                <Search className="h-8 w-8 text-muted-foreground mx-auto mb-2 opacity-50" />
                <p className="font-medium text-sm">No matching records found</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Try checking the spelling or searching by a different identifier (e.g., SKU, IMEI, Tracking #).
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[140px]">Matched Field</TableHead>
                      <TableHead className="w-[180px]">Matched Value</TableHead>
                      <TableHead>Record Details</TableHead>
                      <TableHead className="w-[140px]">Account / Status</TableHead>
                      <TableHead className="w-[80px] text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {hits.map((hit) => (
                      <TableRow key={`${hit.entityType}:${hit.id}:${hit.identifierType}`} className="hover:bg-muted/40">
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            {getEntityIcon(hit.entityType)}
                            {getIdentifierBadge(hit.identifierType)}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-semibold">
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
                              <Badge variant="outline" className="text-[10px]">
                                {hit.accountName}
                              </Badge>
                            )}
                            <Badge variant="secondary" className="text-[10px] font-mono">
                              {hit.status}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Link href={hit.url}>
                            <Button variant="ghost" size="sm" className="h-8 px-2">
                              <ExternalLink className="h-3.5 w-3.5" />
                            </Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between p-4 border-t">
                <span className="text-xs text-muted-foreground">
                  Showing {(page - 1) * 20 + 1}–{Math.min(page * 20, totalHits)} of {totalHits} hits
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => handlePageChange(page - 1)}
                  >
                    <ChevronLeft className="h-4 w-4 mr-1" /> Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => handlePageChange(page + 1)}
                  >
                    Next <ChevronRight className="h-4 w-4 ml-1" />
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
    <React.Suspense fallback={<div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">Loading search...</div>}>
      <SearchContent />
    </React.Suspense>
  );
}
