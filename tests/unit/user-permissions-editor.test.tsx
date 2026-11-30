// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UserManagement } from "@/components/settings/UserManagement";
import { resolvePermissions } from "@/lib/rbac/permissions";
import { ASSIGNABLE_ROLES, PERMISSION_GROUPS, PERMISSION_LABELS, PERMISSIONS, ROLE_LABELS, ROLES } from "@/lib/rbac/roles";

// Keep these tests focused on access state and saved payloads; the real selector is covered in Playwright.
vi.mock("@/components/ui/searchable-select", () => ({
  SearchableSelect: ({ options, onChange, ...props }: any) => (
    <select id={props.id} aria-label={props["aria-label"]} value={props.value} disabled={props.disabled}
      onChange={(event) => onChange(event.target.value)}>
      {options.map((option: any) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
}));

const user = {
  id: "staff-1", name: "Test Operator", email: "operator@example.test", role: ROLES.WAREHOUSE_STAFF,
  roles: [ROLES.WAREHOUSE_STAFF], status: "ACTIVE", twoFactorEnabled: false,
  createdAt: "2026-01-01T00:00:00Z", assignedAccountIds: ["account-1"], assignedLocationIds: ["location-1"],
  permissionOverrides: { [PERMISSIONS.INVENTORY_ADJUST]: "GRANT", [PERMISSIONS.SHIPPING_DISPATCH]: "REVOKE" },
};
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    users: [user],
    ebayAccounts: [{ id: "account-1", accountName: "Main Store", accountCode: "MAIN" }],
    warehouseLocations: [{ id: "location-1", code: "STOCK", name: "Stock", locationType: "AVAILABLE_STOCK" }],
  }) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openCreate(canManageAccess = true) {
  render(<UserManagement currentUserId="admin-1" canManageAccess={canManageAccess} />);
  await screen.findByText(user.name);
  fireEvent.click(screen.getByRole("button", { name: "Add user" }));
  return screen.getByRole("dialog", { name: "Add user" });
}

function selectRole(dialog: HTMLElement, role: string) {
  const singleRole = within(dialog).queryByLabelText("User role");
  if (singleRole) fireEvent.change(singleRole, { target: { value: role } });
  else fireEvent.click(dialog.querySelector(`#new-user-role-${role.toLowerCase()}`)!);
}

function savedBody(method: string) {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === method);
  expect(call).toBeDefined();
  return JSON.parse(call![1].body);
}

describe("user permissions setup", () => {
  it.each(ASSIGNABLE_ROLES)("shows effective permissions for %s and keeps single-role selection isolated", async (role) => {
    const dialog = await openCreate();
    expect(within(dialog).queryByRole("option", { name: ROLE_LABELS.DEVELOPER })).toBeNull();
    selectRole(dialog, role);
    expect((within(dialog).getByLabelText("User role") as HTMLSelectElement).value).toBe(role);
    expect(within(dialog).queryByRole("group", { name: "Assigned roles" })).toBeNull();
    expect(within(dialog).queryByText(/work area/i)).toBeNull();
    const panel = within(dialog).getByRole("region", { name: "Permissions" });
    if (role === ROLES.ADMIN) {
      expect(within(panel).getByText("Full access.")).toBeDefined();
      expect(within(panel).queryByRole("button", { name: "Customize permissions" })).toBeNull();
      return;
    }
    const effective = new Set(resolvePermissions(role));
    for (const permission of PERMISSION_GROUPS.flatMap((group) => group.permissions)) {
      if ([PERMISSIONS.LOCATION_VIEW, PERMISSIONS.LOCATION_MANAGE].includes(permission as any)) continue;
      const row = within(panel).getByText(PERMISSION_LABELS[permission]).parentElement!;
      expect(within(row).getByText(effective.has(permission) ? "Allowed" : "Blocked")).toBeDefined();
    }
    fireEvent.click(within(panel).getByRole("button", { name: "Customize permissions" }));
    expect(within(panel).getByLabelText("Create returns access").textContent)
      .toContain(`Default: ${effective.has(PERMISSIONS.RMA_CREATE) ? "Allowed" : "Blocked"}`);
    expect(within(dialog).queryByText(/eBay accounts \(/) !== null).toBe(role === ROLES.EBAY_STAFF);
  });

  it("combines roles only when requested and submits the selected roles", async () => {
    const dialog = await openCreate();
    selectRole(dialog, ROLES.LABEL_CREATOR);
    fireEvent.click(within(dialog).getByLabelText("Combine roles"));
    selectRole(dialog, ROLES.WAREHOUSE_STAFF);
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "New Operator" } });
    fireEvent.change(within(dialog).getByLabelText("Email address"), { target: { value: "new@example.test" } });
    for (const label of ["Initial password", "Confirm initial password"]) {
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value: "Test-password-123" } });
    }
    fireEvent.submit(within(dialog).getByRole("button", { name: "Create account" }).closest("form")!);
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(savedBody("POST")).toMatchObject({
      role: ROLES.LABEL_CREATOR, roles: [ROLES.LABEL_CREATOR, ROLES.WAREHOUSE_STAFF], assignedLocationIds: ["location-1"],
    });
    expect(savedBody("POST")).not.toHaveProperty("assignedAccountIds");
  });

  it("preserves saved overrides and hidden warehouse assignments on ordinary edits", async () => {
    render(<UserManagement currentUserId="admin-1" canManageAccess />);
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${user.name}` }));
    const dialog = screen.getByRole("dialog", { name: "Edit user" });
    const row = within(dialog).getByText("Adjust inventory counts").parentElement!;
    expect(within(row).getByText("Allowed · Custom")).toBeDefined();
    expect(within(dialog).queryByText(/work area/i)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Updated Name" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
    expect(savedBody("PATCH").permissionOverrides).toEqual(user.permissionOverrides);
    expect(savedBody("PATCH")).not.toHaveProperty("assignedLocationIds");
    expect(savedBody("PATCH")).not.toHaveProperty("assignedAccountIds");
  });

  it("searches permissions, applies overrides and resets to the selected role", async () => {
    const dialog = await openCreate();
    selectRole(dialog, ROLES.LABEL_CREATOR);
    const panel = within(dialog).getByRole("region", { name: "Permissions" });
    fireEvent.change(within(panel).getByLabelText("Search permissions"), { target: { value: "shipping labels" } });
    expect(panel.querySelectorAll("details")).toHaveLength(1);
    expect(panel.querySelector("details")!.open).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "Customize permissions" }));
    fireEvent.change(within(panel).getByLabelText("Create and upload shipping labels access"), { target: { value: "REVOKE" } });
    expect(within(panel).getByText("0/1 allowed")).toBeDefined();
    fireEvent.click(within(panel).getByRole("button", { name: "Reset to role permissions" }));
    expect(within(panel).getByText("1/1 allowed")).toBeDefined();
    expect(within(panel).getByText("Using role permissions")).toBeDefined();
    fireEvent.change(within(panel).getByLabelText("Search permissions"), { target: { value: "no-such-action" } });
    expect(within(panel).getByText("No permissions match your search.")).toBeDefined();
  });

  it("shows account assignments when custom access requires them", async () => {
    const dialog = await openCreate();
    selectRole(dialog, ROLES.LABEL_CREATOR);
    fireEvent.click(within(dialog).getByRole("button", { name: "Customize permissions" }));
    fireEvent.change(within(dialog).getByLabelText("View eBay accounts access"), { target: { value: "GRANT" } });
    expect(within(dialog).getByText(/eBay accounts \(/)).toBeDefined();
    fireEvent.change(within(dialog).getByLabelText("View returns from all accounts access"), { target: { value: "GRANT" } });
    expect(within(dialog).queryByText(/eBay accounts \(/)).toBeNull();
  });

  it("lets non-admin user managers review access without customizing it", async () => {
    const dialog = await openCreate(false);
    expect(within(dialog).queryByRole("option", { name: ROLE_LABELS.ADMIN })).toBeNull();
    expect(within(dialog).queryByRole("option", { name: ROLE_LABELS.DEVELOPER })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Customize permissions" })).toBeNull();
    expect(within(dialog).getByRole("region", { name: "Permissions" })).toBeDefined();
  });

  it("hides the reserved Developer role when editing any other user account", async () => {
    render(<UserManagement currentUserId="dev-1" canManageAccess />);
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${user.name}` }));
    const dialog = screen.getByRole("dialog", { name: "Edit user" });
    expect(within(dialog).queryByRole("option", { name: ROLE_LABELS.DEVELOPER })).toBeNull();
  });
});
