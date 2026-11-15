import { PERMISSIONS, type Permission, ROLES, type Role } from "./roles";

const P = PERMISSIONS;
const permissionSet = (...permissions: Permission[]) => new Set<Permission>(permissions);

/** Default access for each role. Per-user overrides are applied on top. */
export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  ADMIN: new Set<Permission>(Object.values(P)),
  MANAGER: permissionSet(
    P.RMA_CREATE, P.RMA_ACCEPT, P.RMA_VIEW, P.RMA_UPDATE, P.RMA_TRANSITION, P.RMA_CANCEL,
    P.RMA_VIEW_ALL_ACCOUNTS, P.RMA_OVERRIDE_DUPLICATE,
    P.RMA_CANCEL_AFTER_RECEIPT,
    P.RMA_PROCESS,
    P.RECEIVING_VIEW, P.RECEIVING_CONFIRM, P.RECEIVING_LOG_DISCREPANCY,
    P.INSPECTION_VIEW, P.INSPECTION_EXECUTE, P.INSPECTION_RECOMMEND,
    P.DISPOSITION_VIEW, P.DISPOSITION_PROPOSE, P.DISPOSITION_APPROVE, P.CAN_APPROVE_SCRAP,
    P.INVENTORY_VIEW, P.INVENTORY_VIEW_STOCK, P.INVENTORY_MOVE, P.INVENTORY_ADJUST, P.INVENTORY_COST_VIEW, P.INVENTORY_PRICE_MANAGE, P.INVENTORY_PUTAWAY, P.INVENTORY_VIEW_LEDGER,
    P.SHIPPING_VIEW, P.SHIPPING_CREATE_ORDER, P.SHIPPING_PICK, P.SHIPPING_PACK, P.SHIPPING_DISPATCH, P.SHIPPING_CANCEL,
    P.EBAY_ACCOUNT_VIEW, P.VENDOR_MANAGE, P.VENDOR_VIEW, P.LOCATION_MANAGE, P.LOCATION_VIEW,
    P.USER_VIEW, P.AUDIT_LOG_VIEW, P.REPORT_VIEW_ALL, P.REPORT_EXPORT
  ),
  WAREHOUSE_STAFF: permissionSet(
    P.RMA_ACCEPT, P.RMA_VIEW,
    P.RECEIVING_VIEW, P.RECEIVING_CONFIRM, P.RECEIVING_LOG_DISCREPANCY,
    P.INSPECTION_VIEW, P.INSPECTION_EXECUTE, P.INSPECTION_RECOMMEND,
    P.DISPOSITION_VIEW, P.DISPOSITION_PROPOSE,
    P.INVENTORY_VIEW, P.INVENTORY_VIEW_STOCK,
    P.SHIPPING_VIEW, P.SHIPPING_PICK, P.SHIPPING_PACK, P.SHIPPING_DISPATCH,
    P.LOCATION_VIEW, P.VENDOR_VIEW
  ),
  EBAY_STAFF: permissionSet(
    P.RMA_CREATE, P.RMA_VIEW, P.RMA_UPDATE, P.RMA_TRANSITION, P.RMA_CANCEL,
    P.RMA_PROCESS,
    P.DISPOSITION_VIEW, P.DISPOSITION_PROPOSE,
    P.INVENTORY_VIEW, P.INVENTORY_VIEW_STOCK, P.SHIPPING_VIEW, P.SHIPPING_CREATE_ORDER,
    P.EBAY_ACCOUNT_VIEW, P.VENDOR_VIEW, P.REPORT_VIEW_SCOPED, P.REPORT_EXPORT
  ),
  VIEW_ONLY: permissionSet(
    P.RMA_VIEW, P.RMA_VIEW_ALL_ACCOUNTS,
    P.RECEIVING_VIEW, P.INSPECTION_VIEW, P.DISPOSITION_VIEW,
    P.INVENTORY_VIEW, P.INVENTORY_VIEW_STOCK, P.INVENTORY_VIEW_LEDGER, P.SHIPPING_VIEW,
    P.EBAY_ACCOUNT_VIEW, P.VENDOR_VIEW, P.LOCATION_VIEW,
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
  permissions?: readonly Permission[];
}

export function isPermission(value: string): value is Permission {
  return (Object.values(P) as string[]).includes(value);
}

/** Resolve role defaults plus explicit user grants/restrictions. Admin remains full access. */
export function resolvePermissions(
  role: Role,
  overrides: readonly { permission: string; effect: string }[] = []
): Permission[] {
  const effective = new Set<Permission>(ROLE_PERMISSIONS[role] ?? []);
  if (role !== ROLES.ADMIN) {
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
  return ROLE_PERMISSIONS[subject.role]?.has(permission) ?? false;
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
