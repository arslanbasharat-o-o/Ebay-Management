"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Search, Loader2, ArrowRight, X } from "lucide-react";
import type { SearchHit } from "@/lib/search/service";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { formatDisplayValue, formatIdentifierLabel } from "@/lib/ui/display-labels";

interface GlobalSearchModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function GlobalSearchModal({ open, onOpenChange }: GlobalSearchModalProps) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [hits, setHits] = React.useState<SearchHit[]>([]);
  const [searchState, setSearchState] = React.useState<ResourceLoadState>({ status: "idle" });
  const loading = searchState.status === "loading";
  const searchError = getResourceLoadError(searchState);
  const requestId = React.useRef(0);

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setHits([]);
      return;
    }
  }, [open]);

  React.useEffect(() => {
    if (!query.trim()) {
      setHits([]);
      setSearchState({ status: "idle" });
      return;
    }

    const currentRequestId = ++requestId.current;
    const controller = new AbortController();
    setHits([]);
    setSearchState({ status: "loading" });
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query.trim())}&limit=8`, {
          signal: controller.signal,
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || "Couldn't complete the search. Try again.");
        if (currentRequestId !== requestId.current) return;
        setHits(Array.isArray(data?.hits) ? data.hits : []);
        setSearchState({ status: "ready" });
      } catch (err) {
        if (controller.signal.aborted || currentRequestId !== requestId.current) return;
        console.error("Quick search error:", err);
        setHits([]);
        setSearchState({
          status: "unavailable",
          message: err instanceof Error ? err.message : "Couldn't complete the search. Try again.",
        });
      }
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
      requestId.current += 1;
    };
  }, [query]);

  const handleSelect = (url: string) => {
    onOpenChange(false);
    router.push(url);
  };

  const handleFullSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    onOpenChange(false);
    router.push(`/search?q=${encodeURIComponent(query.trim())}`);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden p-0 shadow-2xl sm:max-w-2xl border-border bg-card">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <form onSubmit={handleFullSearch} className="relative flex items-center border-b px-4">
          <Search className="h-5 w-5 text-muted-foreground mr-2.5 shrink-0" aria-hidden="true" />
          <Input
            aria-label="Search returns, shipments, or stock"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search returns, items, or tracking…"
            className="h-14 border-0 pl-0 pr-16 text-base shadow-none placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring bg-transparent"
            autoFocus
          />
          <div className="absolute right-12 flex items-center gap-1.5">
            {loading && (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
            )}
            {query.trim() && !loading && (
              <Button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                variant="icon"
                size="icon"
                className="size-7 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
          </div>
        </form>

        <div className="max-h-[360px] overflow-y-auto p-2">
          {searchError && <div role="alert" className="p-6 text-center text-sm text-destructive">{searchError}</div>}

          {query.trim() && hits.length === 0 && !loading && !searchError && (
            <div className="p-6 text-center text-sm text-muted-foreground">
              No results for &ldquo;{query}&rdquo;.
            </div>
          )}

          {hits.length > 0 && (
            <div className="space-y-1">
              {hits.map((hit) => (
                <Button
                  type="button"
                  key={`${hit.entityType}:${hit.id}:${hit.identifierType}`}
                  onClick={() => handleSelect(hit.url)}
                  variant="ghost"
                  className="group h-auto w-full justify-between whitespace-normal rounded-md px-3 py-2 text-left"
                >
                  <div className="flex flex-col gap-0.5 min-w-0 pr-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="px-1 py-0 font-mono text-xs">
                        {formatIdentifierLabel(hit.identifierType)}
                      </Badge>
                      <span className="truncate text-sm font-medium">{hit.title}</span>
                    </div>
                    <span className="text-xs text-muted-foreground truncate">{hit.subtitle}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="secondary" className="text-xs font-mono">
                      {formatDisplayValue(hit.status)}
                    </Badge>
                    <ArrowRight className="h-4 w-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                  </div>
                </Button>
              ))}
            </div>
          )}
        </div>

        {query.trim() ? (
          <div className="border-t p-2.5 bg-muted/30 flex justify-end items-center text-xs text-muted-foreground px-4">
            <Button
              asChild
              variant="link"
              size="sm"
              className="h-auto gap-1 rounded-sm px-0 py-0 font-medium text-primary"
            >
              <Link
                href={`/search?q=${encodeURIComponent(query.trim())}`}
                onClick={() => onOpenChange(false)}
              >
                View all results <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-between border-t border-border/50 bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground shadow-xs">↵</kbd>
                <span>Search all</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground shadow-xs">Esc</kbd>
                <span>Close</span>
              </span>
            </div>
            <span className="text-xs text-muted-foreground">Search returns, stock, or accounts</span>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
