"use client";

import * as React from "react";
import { Columns3, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useStickyState } from "@/lib/ui/use-sticky-state";

export interface TableColumnDef {
  id: string;
  label: string;
  /** Required columns stay visible so users cannot hide key identifiers or actions. */
  required?: boolean;
  /** Defaults to true when omitted. */
  defaultVisible?: boolean;
}

/**
 * Manages persisted column visibility for a table while keeping required
 * columns visible and reporting exact column counts for loading/empty spans.
 */
export function useTableColumns<const T extends readonly TableColumnDef[]>(
  storageKey: string,
  columns: T
) {
  type ColumnId = T[number]["id"];
  const [storedIds, setStoredIds] = useStickyState<string[] | null>(storageKey, null);

  const defaultIds = React.useMemo(
    () => columns.filter((col) => col.required || col.defaultVisible !== false).map((col) => col.id),
    [columns]
  );

  const validOptionalIds = React.useMemo(
    () => new Set(columns.filter((col) => !col.required).map((col) => col.id)),
    [columns]
  );

  const visibleSet = React.useMemo(() => {
    const active = new Set<string>();
    const chosen = Array.isArray(storedIds) ? storedIds : defaultIds;
    for (const col of columns) {
      if (col.required) {
        active.add(col.id);
      } else if (chosen.includes(col.id) && validOptionalIds.has(col.id)) {
        active.add(col.id);
      }
    }
    return active;
  }, [columns, defaultIds, storedIds, validOptionalIds]);

  const isVisible = React.useCallback(
    (id: ColumnId | string) => visibleSet.has(id),
    [visibleSet]
  );

  const toggleColumn = React.useCallback(
    (id: ColumnId | string) => {
      const target = columns.find((col) => col.id === id);
      if (!target || target.required) return;

      setStoredIds((prev) => {
        const currentIds = Array.isArray(prev) ? prev : defaultIds;
        const nextSet = new Set(currentIds.filter((entry) => validOptionalIds.has(entry)));
        if (nextSet.has(id)) {
          nextSet.delete(id);
        } else {
          nextSet.add(id);
        }
        return Array.from(nextSet);
      });
    },
    [columns, defaultIds, setStoredIds, validOptionalIds]
  );

  const resetColumns = React.useCallback(() => {
    setStoredIds(null);
  }, [setStoredIds]);

  const hiddenCount = React.useMemo(
    () => columns.filter((col) => !col.required && !visibleSet.has(col.id)).length,
    [columns, visibleSet]
  );

  const visibleCount = visibleSet.size;

  return {
    columns,
    isVisible,
    toggleColumn,
    resetColumns,
    visibleCount,
    hiddenCount,
    isCustomized: storedIds !== null,
  };
}

/**
 * Dropdown menu letting users toggle optional table columns on or off without
 * losing required identifier/action columns or breaking row spans.
 */
export function ColumnVisibilityMenu({
  columns,
  isVisible,
  onToggle,
  onReset,
  isCustomized = false,
  hiddenCount = 0,
  className,
}: {
  columns: readonly TableColumnDef[];
  isVisible: (id: string) => boolean;
  onToggle: (id: string) => void;
  onReset?: () => void;
  isCustomized?: boolean;
  hiddenCount?: number;
  className?: string;
}) {
  const toggleable = columns.filter((col) => !col.required);
  if (toggleable.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Choose table columns"
          className={className ? `gap-1.5 ${className}` : "gap-1.5"}
        >
          <Columns3 className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span>Columns</span>
          {hiddenCount > 0 && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
              -{hiddenCount}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          Visible columns
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {toggleable.map((col) => (
          <DropdownMenuCheckboxItem
            key={col.id}
            checked={isVisible(col.id)}
            onCheckedChange={() => onToggle(col.id)}
            onSelect={(event) => event.preventDefault()}
            className="min-h-[36px] py-1.5 text-sm"
          >
            {col.label}
          </DropdownMenuCheckboxItem>
        ))}
        {onReset && isCustomized && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => onReset()}
              className="min-h-[36px] py-1.5 text-xs text-muted-foreground"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>Reset defaults</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Slices a client-side list into pages and resets back to page 1 when filters change.
 */
export function useClientPagination<T>(
  items: readonly T[],
  resetKey: string,
  pageSize = 25
) {
  const [page, setPage] = React.useState(1);
  const previousResetKey = React.useRef(resetKey);

  React.useEffect(() => {
    if (previousResetKey.current !== resetKey) {
      previousResetKey.current = resetKey;
      setPage(1);
    }
  }, [resetKey]);

  const effectivePage = previousResetKey.current !== resetKey ? 1 : page;
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, effectivePage), totalPages);
  const start = (safePage - 1) * pageSize;
  const pageItems = items.slice(start, start + pageSize);

  return {
    page: safePage,
    setPage,
    pageSize,
    total,
    totalPages,
    pageItems,
  };
}

/**
 * Shared footer pagination bar matching the standard operational table card chrome.
 */
export function TablePagination({
  page,
  totalPages,
  total,
  pageSize,
  noun = "items",
  onPageChange,
  loading = false,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  noun?: string;
  onPageChange: (nextPage: number) => void;
  loading?: boolean;
}) {
  if (loading || total <= 0) return null;

  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotalPages);
  const from = (safePage - 1) * pageSize + 1;
  const to = Math.min(safePage * pageSize, total);

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
      <span className="tabular-nums">
        Showing {from}–{to} of {total} {noun}
      </span>
      {safeTotalPages > 1 && (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={safePage <= 1}
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
          >
            Previous
          </Button>
          <span className="tabular-nums px-1">
            Page {safePage} of {safeTotalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={safePage >= safeTotalPages}
            onClick={() => onPageChange(Math.min(safeTotalPages, safePage + 1))}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
