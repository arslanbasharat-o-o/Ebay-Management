"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import {
  KeyRound,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableStateRow,
} from "@/components/ui/table";
import { TableSkeletonRows } from "@/components/ui/skeleton";
import {
  ALL_ROLES,
  canAssignDeveloperRole,
  normalizeUserRoles,
  PERMISSION_GROUPS,
  PERMISSION_LABELS,
  PERMISSIONS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  ROLES,
  type Permission,
  type Role,
} from "@/lib/rbac/roles";

import { isFullAccessRole, resolvePermissions } from "@/lib/rbac/permissions";
import {
  ColumnVisibilityMenu,
  TablePagination,
  useClientPagination,
  useTableColumns,
  type TableColumnDef,
} from "@/components/ui/table-controls";

const USER_COLUMNS: readonly TableColumnDef[] = [
  { id: "user", label: "User", required: true },
  { id: "role", label: "Role" },
  { id: "status", label: "Status" },
  { id: "twoFactor", label: "Two-step sign-in" },
  { id: "added", label: "Added" },
  { id: "actions", label: "Actions", required: true },
];

type AccountStatus = "ACTIVE" | "INACTIVE";

interface ManagedUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  roles?: Role[];
  status: AccountStatus;
  twoFactorEnabled: boolean;
  createdAt: string;
  permissionOverrides: Partial<Record<Permission, "GRANT" | "REVOKE">>;
  assignedAccountIds?: string[];
  assignedLocationIds?: string[];
}

interface AccountScopeOption {
  id: string;
  accountName: string;
  accountCode: string;
}

interface LocationScopeOption {
  id: string;
  code: string;
  name: string;
  locationType: string;
}

interface CreateUserForm {
  name: string;
  email: string;
  roles: Role[];
  password: string;
  confirmPassword: string;
  permissionOverrides: Partial<Record<Permission, "GRANT" | "REVOKE">>;
  assignedAccountIds: string[];
  assignedLocationIds: string[];
}

interface EditUserForm {
  name: string;
  roles: Role[];
  status: AccountStatus;
  permissionOverrides: Partial<Record<Permission, "GRANT" | "REVOKE">>;
  assignedAccountIds: string[];
}

const EMPTY_CREATE_FORM: CreateUserForm = {
  name: "",
  email: "",
  roles: [ROLES.VIEW_ONLY],
  password: "",
  confirmPassword: "",
  permissionOverrides: {},
  assignedAccountIds: [],
  assignedLocationIds: [],
};

function toggleRoleSelection(currentRoles: Role[], targetRole: Role): Role[] {
  const exists = currentRoles.includes(targetRole);
  if (exists) {
    if (currentRoles.length <= 1) return currentRoles;
    return currentRoles.filter((role) => role !== targetRole);
  }
  return [...currentRoles, targetRole];
}

function RoleSelector({
  selectedRoles,
  onChange,
  disabled = false,
  restrictAdminAndManager = false,
  allowDeveloperRole = false,
  idPrefix,
}: {
  selectedRoles: Role[];
  onChange: (roles: Role[]) => void;
  disabled?: boolean;
  restrictAdminAndManager?: boolean;
  allowDeveloperRole?: boolean;
  idPrefix: string;
}) {
  const [combineRoles, setCombineRoles] = React.useState(selectedRoles.length > 1);
  const options = ALL_ROLES.filter(
    (role) =>
      (!restrictAdminAndManager || (!isFullAccessRole(role) && role !== ROLES.MANAGER)) &&
      (allowDeveloperRole || role !== ROLES.DEVELOPER || selectedRoles.includes(ROLES.DEVELOPER))
  );
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={combineRoles ? undefined : `${idPrefix}-role-choice`} className="text-sm font-medium">{combineRoles ? "Roles" : "Role"}</label>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={combineRoles}
            disabled={disabled}
            onChange={(event) => {
              setCombineRoles(event.target.checked);
              if (!event.target.checked) onChange(selectedRoles.slice(0, 1));
            }}
            className="h-4 w-4 accent-primary"
          />
          Combine roles
        </label>
      </div>
      {!combineRoles ? (
        <>
          <SearchableSelect
            id={`${idPrefix}-role-choice`}
            aria-label="User role"
            value={selectedRoles[0]}
            disabled={disabled}
            options={options.map((role) => ({ value: role, label: ROLE_LABELS[role] }))}
            onChange={(role) => onChange([role as Role])}
          />
          <p className="text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[selectedRoles[0] ?? ROLES.VIEW_ONLY]}</p>
        </>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Assigned roles">
          {options.map((role) => {
            const checked = selectedRoles.includes(role);
            const cannotUncheck = checked && selectedRoles.length <= 1;
            const inputId = `${idPrefix}-role-${role.toLowerCase()}`;
            return (
              <label
                key={role}
                htmlFor={inputId}
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors ${
                  checked ? "border-primary/50 bg-primary/5" : "border-border bg-card hover:bg-muted/40"
                } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
              >
                <input
                  id={inputId}
                  type="checkbox"
                  name={`${idPrefix}-role`}
                  checked={checked}
                  disabled={disabled || cannotUncheck}
                  onChange={() => onChange(toggleRoleSelection(selectedRoles, role))}
                  className="mt-0.5 h-4 w-4 rounded border-input accent-primary"
                />
                <span className="min-w-0">
                  <span className="block font-medium text-foreground">{ROLE_LABELS[role]}</span>
                  <span className="block text-xs text-muted-foreground">{ROLE_DESCRIPTIONS[role]}</span>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PermissionEditor({
  roles,
  value,
  onChange,
  idPrefix,
  canManageAccess,
}: {
  roles: Role[];
  value: Partial<Record<Permission, "GRANT" | "REVOKE">>;
  onChange: (next: Partial<Record<Permission, "GRANT" | "REVOKE">>) => void;
  idPrefix: string;
  canManageAccess: boolean;
}) {
  const [customizing, setCustomizing] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const defaults = new Set(resolvePermissions(roles));
  const effective = new Set(resolvePermissions(roles, Object.entries(value).map(([permission, effect]) => ({ permission, effect }))));
  const overrideCount = Object.keys(value).length;
  const isAdmin = roles.some(isFullAccessRole);
  const canCustomize = canManageAccess && !isAdmin;
  const showControls = customizing && canCustomize;
  // Location capabilities remain internal; hiding controls must not rewrite saved access.
  const groups = PERMISSION_GROUPS.map((group) => ({
    ...group,
    permissions: group.permissions.filter((permission) =>
      permission !== PERMISSIONS.LOCATION_VIEW && permission !== PERMISSIONS.LOCATION_MANAGE
    ),
  }));
  const filteredGroups = groups.map((group) => ({
    ...group,
    permissions: group.permissions.filter((permission) =>
      `${group.label} ${PERMISSION_LABELS[permission]}`.toLowerCase().includes(query.trim().toLowerCase())
    ),
  })).filter((group) => group.permissions.length > 0);

  return (
    <section aria-label="Permissions" className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">Permissions</span>
        {canCustomize && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={showControls}
            onClick={() => setCustomizing(!customizing)}
          >
            {showControls ? "Done customizing" : "Customize permissions"}
          </Button>
        )}
      </div>
      {isAdmin ? <p className="text-sm text-muted-foreground">Full access.</p> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {overrideCount ? `${overrideCount} custom permission${overrideCount === 1 ? "" : "s"}` : "Using role permissions"}
            </span>
            {canCustomize && overrideCount > 0 && (
              <Button type="button" variant="ghost" size="sm" onClick={() => onChange({})}>
                Reset to role permissions
              </Button>
            )}
          </div>
          <Input
            aria-label="Search permissions"
            placeholder="Search permissions"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-9"
          />
          <div className="grid gap-2 sm:grid-cols-2">
            {filteredGroups.map((group) => (
              <details key={group.label} open={query.trim() ? true : undefined} className="self-start rounded-md border px-3 py-2 sm:open:col-span-2">
                <summary className="cursor-pointer text-sm font-medium">
                  {group.label}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {group.permissions.filter((permission) => effective.has(permission)).length}/{group.permissions.length} allowed
                  </span>
                </summary>
                <div className="mt-2 divide-y">
                  {group.permissions.map((permission) => {
                    const id = `${idPrefix}-${permission.toLowerCase()}`;
                    const allowed = effective.has(permission);
                    return (
                      <div key={permission} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                        <label htmlFor={showControls ? id : undefined} className="text-xs font-medium">
                          {PERMISSION_LABELS[permission]}
                        </label>
                        {showControls ? (
                          <SearchableSelect
                            id={id}
                            aria-label={`${PERMISSION_LABELS[permission]} access`}
                            className="w-44 shrink-0"
                            triggerClassName="h-8 text-xs py-1"
                            value={value[permission] ?? "DEFAULT"}
                            onChange={(effect) => {
                              const next = { ...value };
                              if (effect === "DEFAULT") delete next[permission];
                              else next[permission] = effect as "GRANT" | "REVOKE";
                              onChange(next);
                            }}
                            options={[
                              { value: "DEFAULT", label: `Default: ${defaults.has(permission) ? "Allowed" : "Blocked"}` },
                              { value: "GRANT", label: "Allow" },
                              { value: "REVOKE", label: "Block" },
                            ]}
                          />
                        ) : (
                          <Badge variant={allowed ? "success" : "secondary"} className="font-normal">
                            {allowed ? "Allowed" : "Blocked"}{value[permission] ? " · Custom" : ""}
                          </Badge>
                        )}
                      </div>
                    );
                  })}
                </div>
              </details>
            ))}
            {filteredGroups.length === 0 && <p className="text-sm text-muted-foreground">No permissions match your search.</p>}
          </div>
        </>
      )}
    </section>
  );
}

function needsAccountAssignment(roles: Role[], overrides: Partial<Record<Permission, "GRANT" | "REVOKE">>) {
  const permissions = new Set(resolvePermissions(roles, Object.entries(overrides).map(([permission, effect]) => ({ permission, effect }))));
  return permissions.has(PERMISSIONS.EBAY_ACCOUNT_VIEW) && !permissions.has(PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
}

function ScopeAssignmentSelector({
  label,
  options,
  selectedIds,
  onChange,
  disabled = false,
  idPrefix,
}: {
  label: string;
  options: Array<{ id: string; title: string; subtitle?: string }>;
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  disabled?: boolean;
  idPrefix: string;
}) {
  if (options.length === 0) return <p className="text-sm text-muted-foreground">No active eBay accounts.</p>;
  const allSelected = options.every((option) => selectedIds.includes(option.id));
  const toggleAll = () => {
    onChange(allSelected ? [] : options.map((option) => option.id));
  };
  const toggleOne = (id: string) => {
    onChange(
      selectedIds.includes(id)
        ? selectedIds.filter((entry) => entry !== id)
        : [...selectedIds, id]
    );
  };

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">
          {label} ({selectedIds.length}/{options.length})
        </span>
        {!disabled && (
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={toggleAll}>
            {allSelected ? "Clear all" : "Select all"}
          </Button>
        )}
      </div>
      <div className="grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
        {options.map((option) => {
          const checked = selectedIds.includes(option.id);
          const inputId = `${idPrefix}-${option.id}`;
          return (
            <label
              key={option.id}
              htmlFor={inputId}
              className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                checked ? "border-primary/50 bg-primary/5" : "border-border bg-card hover:bg-muted/40"
              } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
            >
              <input
                id={inputId}
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={() => toggleOne(option.id)}
                className="h-4 w-4 shrink-0 rounded border-input accent-primary"
              />
              <span className="min-w-0 truncate font-medium text-foreground">
                {option.title}
                {option.subtitle ? (
                  <span className="ml-1 font-mono text-[11px] font-normal text-muted-foreground">
                    {option.subtitle}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

export function UserManagement({ currentUserId, canManageAccess = true }: { currentUserId?: string; canManageAccess?: boolean }) {
  const [users, setUsers] = React.useState<ManagedUser[]>([]);
  const [ebayAccountOptions, setEbayAccountOptions] = React.useState<AccountScopeOption[]>([]);
  const [locationOptions, setLocationOptions] = React.useState<LocationScopeOption[]>([]);
  const [loadingUsers, setLoadingUsers] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [actionMessage, setActionMessage] = React.useState<string | null>(null);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [createForm, setCreateForm] = React.useState<CreateUserForm>(EMPTY_CREATE_FORM);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  const [editUser, setEditUser] = React.useState<ManagedUser | null>(null);
  const [editForm, setEditForm] = React.useState<EditUserForm>({
    name: "",
    roles: [ROLES.VIEW_ONLY],
    status: "ACTIVE",
    permissionOverrides: {},
    assignedAccountIds: [],
  });
  const [savingEdit, setSavingEdit] = React.useState(false);
  const [editError, setEditError] = React.useState<string | null>(null);

  const [resetUser, setResetUser] = React.useState<ManagedUser | null>(null);
  const [resetting, setResetting] = React.useState(false);
  const [resetError, setResetError] = React.useState<string | null>(null);

  const fetchUsers = React.useCallback(async () => {
    setLoadingUsers(true);
    setLoadError(null);
    try {
      const response = await workflowFetch("/api/admin/users", { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data?.users)) {
        throw new Error(data?.error || "Couldn't load user accounts.");
      }
      setUsers(data.users as ManagedUser[]);
      setEbayAccountOptions(Array.isArray(data?.ebayAccounts) ? data.ebayAccounts : []);
      setLocationOptions(Array.isArray(data?.warehouseLocations) ? data.warehouseLocations : []);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Couldn't load user accounts.");
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  React.useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const filteredUsers = React.useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return users;
    return users.filter((user) => {
      const assignedRoles = normalizeUserRoles(user.role, user.roles);
      const rolesText = assignedRoles.map((role) => ROLE_LABELS[role] ?? role).join(" ");
      return `${user.name} ${user.email} ${rolesText} ${user.status}`
        .toLowerCase()
        .includes(query);
    });
  }, [search, users]);

  const openCreateDialog = () => {
    setCreateForm({
      ...EMPTY_CREATE_FORM,
      assignedAccountIds: ebayAccountOptions.map((account) => account.id),
      assignedLocationIds: locationOptions.map((loc) => loc.id),
    });
    setCreateError(null);
    setCreateOpen(true);
  };

  const closeCreateDialog = () => {
    setCreateOpen(false);
    setCreateForm(EMPTY_CREATE_FORM);
    setCreateError(null);
  };

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreateError(null);
    setActionMessage(null);

    if (createForm.password !== createForm.confirmPassword) {
      setCreateError("The passwords don't match.");
      return;
    }

    setCreating(true);
    try {
      const response = await workflowFetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: createForm.name,
          email: createForm.email,
          role: createForm.roles[0],
          roles: createForm.roles,
          password: createForm.password,
          permissionOverrides: createForm.roles.some(isFullAccessRole) ? {} : createForm.permissionOverrides,
          ...(canManageAccess && !createForm.roles.some(isFullAccessRole)
            ? {
                ...(needsAccountAssignment(createForm.roles, createForm.permissionOverrides)
                  ? { assignedAccountIds: createForm.assignedAccountIds } : {}),
                assignedLocationIds: createForm.assignedLocationIds,
              }
            : {}),
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Couldn't create this account.");

      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE_FORM);
      setActionMessage("Account created.");
      await fetchUsers();
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Couldn't create this account.");
    } finally {
      setCreating(false);
    }
  };

  const openEdit = (user: ManagedUser) => {
    const parsedRoles = normalizeUserRoles(user.role, user.roles);
    setEditUser(user);
    setEditForm({
      name: user.name,
      roles: parsedRoles.length > 0 ? parsedRoles : [ROLES.VIEW_ONLY],
      status: user.status,
      permissionOverrides: { ...user.permissionOverrides },
      assignedAccountIds: [...(user.assignedAccountIds ?? [])],
    });
    setEditError(null);
  };

  const handleSaveEdit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editUser) return;
    setSavingEdit(true);
    setEditError(null);
    setActionMessage(null);

    try {
      const response = await workflowFetch(`/api/admin/users/${encodeURIComponent(editUser.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editForm.name,
          status: editForm.status,
          ...(canManageAccess
            ? {
                role: editForm.roles[0],
                roles: editForm.roles,
                permissionOverrides: editForm.roles.some(isFullAccessRole) ? {} : editForm.permissionOverrides,
                ...(needsAccountAssignment(editForm.roles, editForm.permissionOverrides)
                  ? { assignedAccountIds: editForm.assignedAccountIds } : {}),
              }
            : {}),
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Couldn't update this account.");

      setEditUser(null);
      setActionMessage("Account updated.");
      await fetchUsers();
    } catch (error) {
      setEditError(error instanceof Error ? error.message : "Couldn't update this account.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleResetTwoStep = async () => {
    if (!resetUser) return;
    setResetting(true);
    setResetError(null);
    setActionMessage(null);

    try {
      const response = await workflowFetch("/api/admin/users/reset-mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: resetUser.email }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Couldn't reset two-step sign-in.");

      setResetUser(null);
      setActionMessage("Two-step sign-in reset.");
      await fetchUsers();
    } catch (error) {
      setResetError(error instanceof Error ? error.message : "Couldn't reset two-step sign-in.");
    } finally {
      setResetting(false);
    }
  };

  const {
    columns: userColumns,
    isVisible,
    toggleColumn,
    resetColumns,
    visibleCount,
    hiddenCount,
    isCustomized,
  } = useTableColumns("settings.users.columns.v1", USER_COLUMNS);
  const {
    page,
    setPage,
    pageSize,
    total,
    totalPages,
    pageItems,
  } = useClientPagination(filteredUsers, search, 25);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" aria-hidden="true" />
            User accounts
          </CardTitle>
          <Badge variant="outline">{users.length}</Badge>
        </div>
        <Button size="sm" onClick={openCreateDialog}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Add user
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {actionMessage && (
          <div role="status" className="rounded-lg border border-success/20 bg-success/10 p-3 text-sm text-success">
            {actionMessage}
          </div>
        )}

        {loadError && (
          <div role="alert" className="flex flex-col gap-3 rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
            <span>{loadError}</span>
            <Button variant="outline" size="sm" onClick={fetchUsers} isPending={loadingUsers}>
              Try again
            </Button>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              aria-label="Search user accounts"
              placeholder="Search by name, email, role, or status"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-9 pl-9"
            />
          </div>
          <ColumnVisibilityMenu
            columns={userColumns}
            isVisible={isVisible}
            onToggle={toggleColumn}
            onReset={resetColumns}
            hiddenCount={hiddenCount}
            isCustomized={isCustomized}
            className="h-9 self-start sm:self-auto"
          />
        </div>

        <div className="rounded-lg border">
          <Table caption="User accounts">
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                {isVisible("role") && <TableHead>Role</TableHead>}
                {isVisible("status") && <TableHead>Status</TableHead>}
                {isVisible("twoFactor") && <TableHead>Two-step sign-in</TableHead>}
                {isVisible("added") && <TableHead>Added</TableHead>}
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loadingUsers ? (
                <TableSkeletonRows columns={visibleCount} label="Loading user accounts" />
              ) : filteredUsers.length === 0 ? (
                <TableStateRow colSpan={visibleCount} className="py-10 text-muted-foreground">
                  {users.length === 0 ? "No user accounts." : "No users match your search."}
                </TableStateRow>
              ) : (
                pageItems.map((user) => {
                  const isCurrentUser = user.id === currentUserId;
                  return (
                    <TableRow key={user.id}>
                      <TableCell>
                        <div className="min-w-48 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-foreground">{user.name}</span>
                            {isCurrentUser && <Badge variant="info">You</Badge>}
                          </div>
                          <span className="block text-xs text-muted-foreground">{user.email}</span>
                        </div>
                      </TableCell>
                      {isVisible("role") && (
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {normalizeUserRoles(user.role, user.roles).map((assignedRole) => (
                              <Badge key={assignedRole} variant="secondary" className="whitespace-nowrap font-normal">
                                {ROLE_LABELS[assignedRole] ?? assignedRole}
                              </Badge>
                            ))}
                            {Object.keys(user.permissionOverrides).length > 0 && !normalizeUserRoles(user.role, user.roles).some(isFullAccessRole) && (
                              <Badge variant="outline" className="whitespace-nowrap font-normal">Custom permissions</Badge>
                            )}
                            {needsAccountAssignment(normalizeUserRoles(user.role, user.roles), user.permissionOverrides) &&
                              (user.assignedAccountIds?.length ?? 0) === 0 && (
                                <Badge variant="warning" className="whitespace-nowrap font-normal">No eBay accounts</Badge>
                              )}
                          </div>
                        </TableCell>
                      )}
                      {isVisible("status") && (
                        <TableCell>
                          {user.status === "ACTIVE" ? (
                            <Badge variant="success">Active</Badge>
                          ) : (
                            <span className="inline-flex items-center text-xs font-medium text-muted-foreground">
                              Inactive
                            </span>
                          )}
                        </TableCell>
                      )}
                      {isVisible("twoFactor") && (
                        <TableCell>
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm">
                            {user.twoFactorEnabled ? (
                              <ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" />
                            ) : (
                              <ShieldAlert className="h-4 w-4 text-warning" aria-hidden="true" />
                            )}
                            {user.twoFactorEnabled ? "On" : "Off"}
                          </span>
                        </TableCell>
                      )}
                      {isVisible("added") && (
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {new Date(user.createdAt).toLocaleDateString()}
                        </TableCell>
                      )}
                      <TableCell>
                        <div className="flex justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openEdit(user)}
                            aria-label={`Edit ${user.name}`}
                          >
                            <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => { setResetUser(user); setResetError(null); }}
                            disabled={isCurrentUser || !user.twoFactorEnabled}
                            aria-label={`Reset two-step sign-in for ${user.name}`}
                            title={isCurrentUser ? "Use your profile settings to manage your own sign-in." : undefined}
                          >
                            <KeyRound className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Reset sign-in
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          <TablePagination
            page={page}
            totalPages={totalPages}
            total={total}
            pageSize={pageSize}
            noun="users"
            onPageChange={setPage}
            loading={loadingUsers}
          />
        </div>
      </CardContent>

      <Dialog open={createOpen} onOpenChange={(open) => { if (creating) return; if (open) setCreateOpen(true); else closeCreateDialog(); }}>
        <DialogContent aria-describedby={undefined} className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add user</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            {createError && (
              <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
                {createError}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <label htmlFor="new-user-name" className="text-sm font-medium">Name</label>
                <Input
                  id="new-user-name"
                  autoComplete="name"
                  maxLength={120}
                  value={createForm.name}
                  onChange={(event) => setCreateForm((form) => ({ ...form, name: event.target.value }))}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="new-user-email" className="text-sm font-medium">Email address</label>
                <Input
                  id="new-user-email"
                  type="email"
                  autoComplete="email"
                  maxLength={255}
                  value={createForm.email}
                  onChange={(event) => setCreateForm((form) => ({ ...form, email: event.target.value }))}
                  required
                />
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <RoleSelector
                  selectedRoles={createForm.roles}
                  restrictAdminAndManager={!canManageAccess}
                  idPrefix="new-user"
                  onChange={(roles) => setCreateForm((form) => ({ ...form, roles }))}
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="new-user-password" className="text-sm font-medium">Initial password</label>
                <Input
                  id="new-user-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  value={createForm.password}
                  onChange={(event) => setCreateForm((form) => ({ ...form, password: event.target.value }))}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="new-user-password-confirm" className="text-sm font-medium">Confirm initial password</label>
                <Input
                  id="new-user-password-confirm"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  value={createForm.confirmPassword}
                  onChange={(event) => setCreateForm((form) => ({ ...form, confirmPassword: event.target.value }))}
                  required
                />
              </div>
            </div>
            <PermissionEditor
              roles={createForm.roles}
              value={createForm.permissionOverrides}
              idPrefix="new-user-permission"
              canManageAccess={canManageAccess}
              onChange={(permissionOverrides) => setCreateForm((form) => ({ ...form, permissionOverrides }))}
            />
            {canManageAccess && needsAccountAssignment(createForm.roles, createForm.permissionOverrides) && (
              <ScopeAssignmentSelector
                label="eBay accounts"
                idPrefix="new-user-acct"
                options={ebayAccountOptions.map((account) => ({
                  id: account.id,
                  title: account.accountName,
                  subtitle: account.accountCode,
                }))}
                selectedIds={createForm.assignedAccountIds}
                onChange={(assignedAccountIds) => setCreateForm((form) => ({ ...form, assignedAccountIds }))}
              />
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeCreateDialog} disabled={creating}>
                Cancel
              </Button>
              <Button type="submit" isPending={creating} loadingText="Creating…">
                Create account
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editUser} onOpenChange={(open) => { if (!savingEdit && !open) setEditUser(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit user</DialogTitle>
            <DialogDescription>
              {editUser?.email}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {editError && (
              <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
                {editError}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <label htmlFor="edit-user-name" className="text-sm font-medium">Name</label>
                <Input
                  id="edit-user-name"
                  autoComplete="name"
                  maxLength={120}
                  value={editForm.name}
                  onChange={(event) => setEditForm((form) => ({ ...form, name: event.target.value }))}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor="edit-user-status" className="text-sm font-medium">Sign-in access</label>
                <SearchableSelect
                  id="edit-user-status"
                  aria-label="Sign-in access"
                  value={editForm.status}
                  disabled={editUser?.id === currentUserId}
                  onChange={(status) => setEditForm((form) => ({ ...form, status: status as AccountStatus }))}
                  placeholder="Select status"
                  searchPlaceholder="Search status..."
                  options={[
                    { value: "ACTIVE", label: "Active" },
                    { value: "INACTIVE", label: "Inactive" },
                  ]}
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              {canManageAccess ? (
                <RoleSelector
                  key={editUser?.id}
                  selectedRoles={editForm.roles}
                  allowDeveloperRole={canAssignDeveloperRole(editUser?.email)}
                  disabled={editUser?.id === currentUserId}
                  idPrefix="edit-user"
                  onChange={(roles) => setEditForm((form) => ({ ...form, roles }))}
                />
              ) : (
                <div className="flex flex-wrap gap-1.5 rounded-md bg-muted/50 px-3 py-2 text-sm">
                  {editForm.roles.map((role) => (
                    <Badge key={role} variant="secondary" className="font-normal">
                      {ROLE_LABELS[role]}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <PermissionEditor
              key={editUser?.id}
              roles={editForm.roles}
              value={editForm.permissionOverrides}
              idPrefix="edit-user-permission"
              canManageAccess={canManageAccess}
              onChange={(permissionOverrides) => setEditForm((form) => ({ ...form, permissionOverrides }))}
            />
            {canManageAccess && needsAccountAssignment(editForm.roles, editForm.permissionOverrides) && (
              <ScopeAssignmentSelector
                label="eBay accounts"
                idPrefix="edit-user-acct"
                options={ebayAccountOptions.map((account) => ({
                  id: account.id,
                  title: account.accountName,
                  subtitle: account.accountCode,
                }))}
                selectedIds={editForm.assignedAccountIds}
                onChange={(assignedAccountIds) => setEditForm((form) => ({ ...form, assignedAccountIds }))}
              />
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditUser(null)} disabled={savingEdit}>
                Cancel
              </Button>
              <Button type="submit" isPending={savingEdit} loadingText="Saving…">
                Save changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!resetUser} onOpenChange={(open) => { if (!resetting && !open) setResetUser(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reset two-step sign-in</DialogTitle>
            <DialogDescription>
              {resetUser?.name} must sign in again and set up two-step sign-in.
            </DialogDescription>
          </DialogHeader>
          {resetError && (
            <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
              {resetError}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setResetUser(null)} disabled={resetting}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={handleResetTwoStep} isPending={resetting} loadingText="Resetting…">
              Reset sign-in
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
