"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Search, Loader2, ArrowRight } from "lucide-react";
import type { SearchHit } from "@/lib/search/service";

interface GlobalSearchModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function GlobalSearchModal({ open, onOpenChange }: GlobalSearchModalProps) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [hits, setHits] = React.useState<SearchHit[]>([]);
  const [loading, setLoading] = React.useState(false);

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
      setLoading(false);
      return;
    }

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query.trim())}&limit=8`);
        if (res.ok) {
          const data = await res.json();
          setHits(data.hits || []);
        }
      } catch (err) {
        console.error("Quick search error:", err);
      } finally {
        setLoading(false);
      }
    }, 200);

    return () => clearTimeout(timer);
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
      <DialogContent className="sm:max-w-2xl p-0 gap-0 overflow-hidden shadow-2xl">
        <DialogTitle className="sr-only">Global Search</DialogTitle>
        <form onSubmit={handleFullSearch} className="flex items-center border-b px-3">
          <Search className="h-5 w-5 text-muted-foreground mr-2 shrink-0" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search RMA #, Order, Item, SKU, Tracking, IMEI, Serial, Shipment, Vendor..."
            className="border-0 focus-visible:ring-0 focus-visible:ring-offset-0 text-base h-13 shadow-none"
            autoFocus
          />
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground ml-2 shrink-0" />}
        </form>

        <div className="max-h-[360px] overflow-y-auto p-2">
          {query.trim() && hits.length === 0 && !loading && (
            <div className="p-6 text-center text-sm text-muted-foreground">
              No results found for &ldquo;{query}&rdquo;.
            </div>
          )}

          {hits.length > 0 && (
            <div className="space-y-1">
              {hits.map((hit) => (
                <button
                  key={`${hit.entityType}:${hit.id}:${hit.identifierType}`}
                  onClick={() => handleSelect(hit.url)}
                  className="w-full text-left p-2.5 rounded-md hover:bg-muted/70 flex items-center justify-between group transition-colors"
                >
                  <div className="flex flex-col gap-0.5 min-w-0 pr-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[10px] uppercase font-mono px-1 py-0">
                        {hit.identifierType.replace(/_/g, " ")}
                      </Badge>
                      <span className="font-semibold text-sm truncate">{hit.title}</span>
                    </div>
                    <span className="text-xs text-muted-foreground truncate">{hit.subtitle}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="secondary" className="text-[10px] font-mono">
                      {hit.status}
                    </Badge>
                    <ArrowRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-primary" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {query.trim() && (
          <div className="border-t p-2.5 bg-muted/30 flex justify-between items-center text-xs text-muted-foreground px-4">
            <span>Press Enter for full results view</span>
            <button
              onClick={handleFullSearch}
              className="text-primary hover:underline font-medium inline-flex items-center gap-1"
            >
              View all results on /search <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
