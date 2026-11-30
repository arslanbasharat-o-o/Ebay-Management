import { normalizeUserRoles, PERMISSIONS, type Permission, ROLES, type Role } from "./roles";

const P = PERMISSIONS;
const permissionSet = (...permissions: Permission[]) => new Set<Permission>(permissions);

export const FULL_ACCESS_ROLES: readonly Role[] = [ROLES.DEVELOPER, ROLES.ADMIN];

/** Default access for each role. Per-user overrides are applied on top. */
export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  DEVELOPER: new Set<Permission>(Object.values(P)),
  ADMIN: new Set<Permission>(Object.values(P)),
  MANAGER: permissionSet(
    P.RMA_CREATE, P.RMA_ACCEPT, P.RMA_VIEW, P.RMA_UPDATE, P.RMA_TRANSITION, P.RMA_CANCEL,
    P.RMA_VIEW_ALL_ACCOUNTS, P.RMA_OVERRIDE_DUPLICATE,
    P.RMA_CANCEL_AFTER_RECEIPT,
    P.RMA_PROCESS,
    P.RECEIVING_VIEW, P.RECEIVING_CONFIRM, P.RECEIVING_LOG_DISCREPANCY,
    P.INSPECTION_VIEW, P.INSPECTION_EXECUTE,
    P.DISPOSITION_VIEW,
    P.INVENTORY_VIEW, P.INVENTORY_VIEW_STOCK, P.INVENTORY_MOVE, P.INVENTORY_MARK_ITEM_ID, P.INVENTORY_ADJUST, P.INVENTORY_COST_VIEW, P.INVENTORY_PRICE_MANAGE, P.INVENTORY_PUTAWAY, P.INVENTORY_VIEW_LEDGER,
    P.SHIPPING_VIEW, P.SHIPPING_CREATE_ORDER, P.SHIPPING_PICK, P.SHIPPING_PACK, P.SHIPPING_CREATE_LABEL, P.SHIPPING_DISPATCH, P.SHIPPING_CANCEL,
    P.EBAY_ACCOUNT_VIEW, P.VENDOR_MANAGE, P.VENDOR_VIEW, P.LOCATION_MANAGE, P.LOCATION_VIEW,
    P.USER_VIEW, P.AUDIT_LOG_VIEW, P.REPORT_VIEW_ALL, P.REPORT_EXPORT
  ),
  WAREHOUSE_STAFF: permissionSet(
    P.RMA_ACCEPT, P.RMA_VIEW,
    P.RECEIVING_VIEW, P.RECEIVING_CONFIRM, P.RECEIVING_LOG_DISCREPANCY,
    P.INSPECTION_VIEW, P.INSPECTION_EXECUTE,
    P.DISPOSITION_VIEW,
    P.INVENTORY_VIEW, P.INVENTORY_VIEW_STOCK, P.INVENTORY_MARK_ITEM_ID,
    P.SHIPPING_VIEW, P.SHIPPING_PICK, P.SHIPPING_PACK, P.SHIPPING_DISPATCH,
    P.LOCATION_VIEW
  ),
  EBAY_STAFF: permissionSet(
    P.RMA_CREATE, P.RMA_VIEW, P.RMA_UPDATE, P.RMA_TRANSITION, P.RMA_CANCEL,
    P.RMA_PROCESS,
    P.DISPOSITION_VIEW, P.DISPOSITION_PROPOSE, P.DISPOSITION_APPROVE,
    P.INVENTORY_VIEW, P.INVENTORY_VIEW_STOCK, P.SHIPPING_VIEW, P.SHIPPING_CREATE_ORDER,
    P.EBAY_ACCOUNT_VIEW, P.VENDOR_VIEW, P.REPORT_VIEW_SCOPED, P.REPORT_EXPORT
  ),
  LABEL_CREATOR: permissionSet(
    P.SHIPPING_VIEW,
    P.SHIPPING_CREATE_LABEL
  ),
  VIEW_ONLY: permissionSet(
    P.RMA_VIEW, P.RMA_VIEW_ALL_ACCOUNTS,
    P.RECEIVING_VIEW, P.INSPECTION_VIEW, P.DISPOSITION_VIEW,
    P.INVENTORY_VIEW, P.INVENTORY_VIEW_STOCK, P.INVENTORY_VIEW_LEDGER, P.SHIPPING_VIEW,
    P.EBAY_ACCOUNT_VIEW, P.LOCATION_VIEW,
    P.AUDIT_LOG_VIEW, P.REPORT_VIEW_ALL
  ),
};

export type PermissionOverrideEffect = "GRANT" | "REVOKE";
export interface PermissionOverride {
  permission: Permission;
  effect: PermissionOverrideEffect;
}

export interface PermissionSubject {
  role: Role;
  roles?: readonly Role[];
  permissions?: readonly Permission[];
}

export function isPermission(value: string): value is Permission {
  return (Object.values(P) as string[]).includes(value);
}

export function getSubjectRoles(subject: Role | PermissionSubject): Role[] {
  if (typeof subject === "string") return [subject];
  return normalizeUserRoles(subject.role, subject.roles);
}

export function hasRole(subject: Role | PermissionSubject, role: Role): boolean {
  return getSubjectRoles(subject).includes(role);
}

export function isFullAccessRole(role: string): boolean {
  return role === ROLES.DEVELOPER || role === ROLES.ADMIN;
}

export function hasFullAccessRole(subject: Role | PermissionSubject): boolean {
  return getSubjectRoles(subject).some((role) => isFullAccessRole(role));
}

/** Resolve role defaults plus explicit user grants/restrictions. Developer & Admin remain full access. */
export function resolvePermissions(
  roleOrRoles: Role | readonly Role[],
  overrides: readonly { permission: string; effect: string }[] = []
): Permission[] {
  const roles = Array.isArray(roleOrRoles)
    ? normalizeUserRoles(undefined, roleOrRoles)
    : normalizeUserRoles(roleOrRoles as Role);
  if (roles.length === 0) return [];
  const effective = new Set<Permission>();
  for (const role of roles) {
    for (const permission of ROLE_PERMISSIONS[role] ?? []) {
      effective.add(permission);
    }
  }
  if (!roles.some((role) => isFullAccessRole(role))) {
    for (const override of overrides) {
      if (!isPermission(override.permission)) continue;
      if (override.effect === "GRANT") effective.add(override.permission);
      if (override.effect === "REVOKE") effective.delete(override.permission);
    }
  }
  return [...effective];
}

export function hasPermission(subject: Role | PermissionSubject, permission: Permission): boolean {
  if (typeof subject === "string") return ROLE_PERMISSIONS[subject]?.has(permission) ?? false;
  if (subject.permissions) return subject.permissions.includes(permission);
  return getSubjectRoles(subject).some((role) => ROLE_PERMISSIONS[role]?.has(permission) ?? false);
}

export function hasAllPermissions(subject: Role | PermissionSubject, permissions: Permission[]): boolean {
  return permissions.every((permission) => hasPermission(subject, permission));
}

export function hasAnyPermission(subject: Role | PermissionSubject, permissions: Permission[]): boolean {
  return permissions.some((permission) => hasPermission(subject, permission));
}

export class ForbiddenError extends Error {
  public readonly statusCode = 403;
  public readonly code = "FORBIDDEN";

  constructor(message = "You don't have access to do that.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export class UnauthorizedError extends Error {
  public readonly statusCode = 401;
  public readonly code = "UNAUTHORIZED";

  constructor(message = "Sign in again to continue.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export interface UserSessionContext extends PermissionSubject {
  userId: string;
  email: string;
  name?: string;
  assignedAccountIds: string[];
  assignedLocationIds: string[];
}

export function assertPermission(user: UserSessionContext, permission: Permission): void {
  if (!hasPermission(user, permission)) {
    throw new ForbiddenError(
      "You don't have permission to do that. Ask an administrator if you need access."
    );
  }
}
