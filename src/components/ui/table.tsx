import * as React from "react";
import { cn } from "@/lib/utils";

type TableProps = React.HTMLAttributes<HTMLTableElement> & {
  caption: string;
};

const Table = React.forwardRef<HTMLTableElement, TableProps>(
  ({ caption, children, className, ...props }, ref) => {
    const viewportRef = React.useRef<HTMLDivElement>(null);
    const [hasMoreRight, setHasMoreRight] = React.useState(false);

    React.useEffect(() => {
      const viewport = viewportRef.current;
      if (!viewport) return;

      const updateScrollHint = () => {
        const hasOverflow = viewport.scrollWidth > viewport.clientWidth + 1;
        const canScrollRight = viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1;
        setHasMoreRight(hasOverflow && canScrollRight);
      };

      updateScrollHint();
      viewport.addEventListener("scroll", updateScrollHint, { passive: true });
      window.addEventListener("resize", updateScrollHint);

      const observer = typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(updateScrollHint);
      observer?.observe(viewport);
      const table = viewport.querySelector("table");
      if (table) observer?.observe(table);

      return () => {
        viewport.removeEventListener("scroll", updateScrollHint);
        window.removeEventListener("resize", updateScrollHint);
        observer?.disconnect();
      };
    }, []);

    return (
      <div
        ref={viewportRef}
        data-table-viewport
        data-table-more-right={hasMoreRight ? "true" : undefined}
        role="region"
        aria-label={`${caption} table`}
        tabIndex={0}
        style={{ containerType: "inline-size" }}
        className="relative min-w-0 w-full overflow-x-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <table
          ref={ref}
          className={cn("w-full min-w-[42rem] caption-bottom text-sm", className)}
          {...props}
        >
          <caption className="sr-only">{caption}</caption>
          {children}
        </table>
      </div>
    );
  }
);
Table.displayName = "Table";

const TableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <thead
    ref={ref}
    className={cn("bg-muted [&_tr]:border-b [&_tr]:border-border/70", className)}
    {...props}
  />
));
TableHeader.displayName = "TableHeader";

const TableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody
    ref={ref}
    className={cn("[&_tr:nth-child(even)]:bg-muted/20 [&_tr:last-child]:border-0", className)}
    {...props}
  />
));
TableBody.displayName = "TableBody";

const TableRow = React.forwardRef<
  HTMLTableRowElement,
  React.HTMLAttributes<HTMLTableRowElement>
>(({ className, ...props }, ref) => (
  <tr
    ref={ref}
    className={cn(
      "border-b border-border/70 transition-colors duration-[var(--motion-fast)] hover:bg-accent/35 focus-within:bg-accent/25 data-[state=selected]:bg-accent/50",
      className
    )}
    {...props}
  />
));
TableRow.displayName = "TableRow";

const TableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement>
>(({ className, scope = "col", ...props }, ref) => (
  <th
    ref={ref}
    scope={scope}
    className={cn(
      "type-table-heading h-11 whitespace-nowrap px-4 text-left align-middle text-muted-foreground [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
      className
    )}
    {...props}
  />
));
TableHead.displayName = "TableHead";

const TableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement>
>(({ className, ...props }, ref) => (
  <td
    ref={ref}
    className={cn(
      "type-ui-copy px-4 py-3 align-middle [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
      className
    )}
    {...props}
  />
));
TableCell.displayName = "TableCell";

function TableStateRow({
  colSpan,
  className,
  children,
}: {
  colSpan: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan} className={cn("py-8 text-center", className)}>
        <div className="table-state-content">{children}</div>
      </TableCell>
    </TableRow>
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableStateRow,
};
