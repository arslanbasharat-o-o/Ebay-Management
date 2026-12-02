// @vitest-environment jsdom
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useClientPagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const TEST_COLUMNS: readonly TableColumnDef[] = [
  { id: "order", label: "Order", required: true },
  { id: "buyer", label: "Buyer" },
  { id: "returnId", label: "Return ID", defaultVisible: false },
  { id: "actions", label: "Actions", required: true },
];

function TestTableHarness({ items, filterKey }: { items: string[]; filterKey: string }) {
  const { columns, isVisible, toggleColumn, resetColumns, visibleCount, hiddenCount, isCustomized } =
    useTableColumns("test.table.columns", TEST_COLUMNS);
  const { page, setPage, pageSize, total, totalPages, pageItems } = useClientPagination(
    items,
    filterKey,
    2
  );

  return (
    <div>
      <ColumnVisibilityMenu
        columns={columns}
        isVisible={isVisible}
        onToggle={toggleColumn}
        onReset={resetColumns}
        hiddenCount={hiddenCount}
        isCustomized={isCustomized}
      />
      <div data-testid="visible-count">{visibleCount}</div>
      <table>
        <thead>
          <tr>
            <th>Order</th>
            {isVisible("buyer") && <th>Buyer</th>}
            {isVisible("returnId") && <th>Return ID</th>}
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {pageItems.map((entry) => (
            <tr key={entry}>
              <td>{entry}</td>
              {isVisible("buyer") && <td>Buyer-{entry}</td>}
              {isVisible("returnId") && <td>RET-{entry}</td>}
              <td>Open</td>
            </tr>
          ))}
        </tbody>
      </table>
      <TablePagination
        page={page}
        totalPages={totalPages}
        total={total}
        pageSize={pageSize}
        noun="records"
        onPageChange={setPage}
      />
    </div>
  );
}

describe("Table column visibility and pagination controls", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("toggles optional columns cleanly without losing required columns and keeps column counts accurate", async () => {
    render(<TestTableHarness items={["A", "B", "C"]} filterKey="all" />);

    expect(screen.getByTestId("visible-count").textContent).toBe("3");
    expect(screen.getByText("Buyer")).toBeDefined();
    expect(screen.queryByText("Return ID")).toBeNull();

    const trigger = screen.getByRole("button", { name: "Choose table columns" });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.keyDown(trigger, { key: "Enter" });

    const returnIdOption = await screen.findByRole("menuitemcheckbox", { name: "Return ID" });
    expect(screen.queryByRole("menuitemcheckbox", { name: "Order" })).toBeNull();
    expect(screen.queryByRole("menuitemcheckbox", { name: "Actions" })).toBeNull();

    fireEvent.click(returnIdOption);
    await waitFor(() => {
      expect(screen.getByTestId("visible-count").textContent).toBe("4");
      expect(screen.getByRole("columnheader", { name: "Return ID", hidden: true })).toBeDefined();
    });

    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Buyer" }));
    await waitFor(() => {
      expect(screen.getByTestId("visible-count").textContent).toBe("3");
      expect(screen.queryByRole("columnheader", { name: "Buyer", hidden: true })).toBeNull();
    });

    fireEvent.click(screen.getByText("Reset defaults"));
    await waitFor(() => {
      expect(screen.getByTestId("visible-count").textContent).toBe("3");
      expect(screen.getByRole("columnheader", { name: "Buyer", hidden: true })).toBeDefined();
      expect(screen.queryByRole("columnheader", { name: "Return ID", hidden: true })).toBeNull();
    });
  });

  it("paginates items and resets to page 1 when the filter key changes", () => {
    const { rerender } = render(
      <TestTableHarness items={["row-1", "row-2", "row-3", "row-4", "row-5"]} filterKey="set-1" />
    );

    expect(screen.getByText("Showing 1–2 of 5 records")).toBeDefined();
    expect(screen.getByText("Page 1 of 3")).toBeDefined();
    expect(screen.getByText("row-1")).toBeDefined();
    expect(screen.queryByText("row-3")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Showing 3–4 of 5 records")).toBeDefined();
    expect(screen.getByText("Page 2 of 3")).toBeDefined();
    expect(screen.getByText("row-3")).toBeDefined();
    expect(screen.queryByText("row-1")).toBeNull();

    rerender(<TestTableHarness items={["row-1", "row-2", "row-3"]} filterKey="set-2" />);
    expect(screen.getByText("Page 1 of 2")).toBeDefined();
    expect(screen.getByText("row-1")).toBeDefined();
  });
});
