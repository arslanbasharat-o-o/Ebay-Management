import { PERMISSIONS, type Permission, ROLES, type Role } from "./roles";

/**
 * Deterministic Role-to-Permissions Mapping
 */
export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  SUPER_ADMIN: new Set<Permission>(Object.values(PERMISSIONS)),

  OPERATIONS_MANAGER: new Set<Permission>([
    // RMA
    PERMISSIONS.RMA_CREATE,
    PERMISSIONS.RMA_VIEW,
    PERMISSIONS.RMA_UPDATE,
    PERMISSIONS.RMA_TRANSITION,
    PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS,
    PERMISSIONS.RMA_OVERRIDE_DUPLICATE,
    // Receiving
    PERMISSIONS.RECEIVING_VIEW,
    PERMISSIONS.RECEIVING_CONFIRM,
    PERMISSIONS.RECEIVING_LOG_DISCREPANCY,
    // Inspection
    PERMISSIONS.INSPECTION_VIEW,
    PERMISSIONS.INSPECTION_EXECUTE,
    PERMISSIONS.INSPECTION_RECOMMEND,
    // Disposition & Scrap
    PERMISSIONS.DISPOSITION_VIEW,
    PERMISSIONS.DISPOSITION_APPROVE,
    PERMISSIONS.CAN_APPROVE_SCRAP,
    // Inventory
    PERMISSIONS.INVENTORY_VIEW,
    PERMISSIONS.INVENTORY_MOVE,
    PERMISSIONS.INVENTORY_ADJUST,
    PERMISSIONS.INVENTORY_PUTAWAY,
    PERMISSIONS.INVENTORY_VIEW_LEDGER,
    // Shipping
    PERMISSIONS.SHIPPING_VIEW,
    PERMISSIONS.SHIPPING_CREATE_ORDER,
    PERMISSIONS.SHIPPING_PICK,
    PERMISSIONS.SHIPPING_PACK,
    PERMISSIONS.SHIPPING_DISPATCH,
    PERMISSIONS.SHIPPING_CANCEL,
    // Master data
    PERMISSIONS.EBAY_ACCOUNT_VIEW,
    PERMISSIONS.VENDOR_MANAGE,
    PERMISSIONS.VENDOR_VIEW,
    PERMISSIONS.LOCATION_MANAGE,
    PERMISSIONS.LOCATION_VIEW,
    // Admin & Audit
    PERMISSIONS.USER_VIEW,
    PERMISSIONS.AUDIT_LOG_VIEW,
    // Reports
    PERMISSIONS.REPORT_VIEW_ALL,
    PERMISSIONS.REPORT_EXPORT,
  ]),

  EBAY_ACCOUNT_OPERATOR: new Set<Permission>([
    PERMISSIONS.RMA_CREATE,
    PERMISSIONS.RMA_VIEW,
    PERMISSIONS.RMA_UPDATE,
    PERMISSIONS.RMA_TRANSITION,
    PERMISSIONS.DISPOSITION_VIEW,
    PERMISSIONS.INVENTORY_VIEW,
    PERMISSIONS.SHIPPING_VIEW,
    PERMISSIONS.SHIPPING_CREATE_ORDER,
    PERMISSIONS.EBAY_ACCOUNT_VIEW,
    PERMISSIONS.VENDOR_VIEW,
    PERMISSIONS.REPORT_VIEW_SCOPED,
    PERMISSIONS.REPORT_EXPORT,
  ]),

  RECEIVING_OPERATOR: new Set<Permission>([
    PERMISSIONS.RMA_VIEW,
    PERMISSIONS.RECEIVING_VIEW,
    PERMISSIONS.RECEIVING_CONFIRM,
    PERMISSIONS.RECEIVING_LOG_DISCREPANCY,
    PERMISSIONS.INVENTORY_VIEW,
    PERMISSIONS.INVENTORY_MOVE,
    PERMISSIONS.LOCATION_VIEW,
  ]),

  INSPECTOR: new Set<Permission>([
    PERMISSIONS.RMA_VIEW,
    PERMISSIONS.INSPECTION_VIEW,
    PERMISSIONS.INSPECTION_EXECUTE,
    PERMISSIONS.INSPECTION_RECOMMEND,
    PERMISSIONS.DISPOSITION_VIEW,
    PERMISSIONS.INVENTORY_VIEW,
    PERMISSIONS.LOCATION_VIEW,
    PERMISSIONS.VENDOR_VIEW,
  ]),

  INVENTORY_CONTROLLER: new Set<Permission>([
    PERMISSIONS.RMA_VIEW,
    PERMISSIONS.INVENTORY_VIEW,
    PERMISSIONS.INVENTORY_MOVE,
    PERMISSIONS.INVENTORY_ADJUST,
    PERMISSIONS.INVENTORY_PUTAWAY,
    PERMISSIONS.INVENTORY_VIEW_LEDGER,
    PERMISSIONS.LOCATION_MANAGE,
    PERMISSIONS.LOCATION_VIEW,
    PERMISSIONS.VENDOR_VIEW,
    PERMISSIONS.REPORT_VIEW_ALL,
    PERMISSIONS.REPORT_EXPORT,
  ]),

  SHIPPING_OPERATOR: new Set<Permission>([
    PERMISSIONS.RMA_VIEW,
    PERMISSIONS.SHIPPING_VIEW,
    PERMISSIONS.SHIPPING_PICK,
    PERMISSIONS.SHIPPING_PACK,
    PERMISSIONS.SHIPPING_DISPATCH,
    PERMISSIONS.INVENTORY_VIEW,
    PERMISSIONS.LOCATION_VIEW,
  ]),

  VIEWER_AUDITOR: new Set<Permission>([
    PERMISSIONS.RMA_VIEW,
    PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS,
    PERMISSIONS.RECEIVING_VIEW,
    PERMISSIONS.INSPECTION_VIEW,
    PERMISSIONS.DISPOSITION_VIEW,
    PERMISSIONS.INVENTORY_VIEW,
    PERMISSIONS.INVENTORY_VIEW_LEDGER,
    PERMISSIONS.SHIPPING_VIEW,
    PERMISSIONS.EBAY_ACCOUNT_VIEW,
    PERMISSIONS.VENDOR_VIEW,
    PERMISSIONS.LOCATION_VIEW,
    PERMISSIONS.AUDIT_LOG_VIEW,
    PERMISSIONS.REPORT_VIEW_ALL,
  ]),
};

/**
 * Standard HTTP Error Classes for RBAC & Security Guards
 */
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

  constructor(message = "Your session has expired. Sign in again.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/**
 * Check if a role possesses a specific permission token
 */
export function hasPermission(role: Role, permission: Permission): boolean {
  const perms = ROLE_PERMISSIONS[role];
  return perms ? perms.has(permission) : false;
}

/**
 * Check if a role possesses ALL required permissions
 */
export function hasAllPermissions(role: Role, permissions: Permission[]): boolean {
  return permissions.every((perm) => hasPermission(role, perm));
}

/**
 * Check if a role possesses ANY of the specified permissions
 */
export function hasAnyPermission(role: Role, permissions: Permission[]): boolean {
  return permissions.some((perm) => hasPermission(role, perm));
}

export interface UserSessionContext {
  userId: string;
  role: Role;
  email: string;
  assignedAccountIds: string[];
  assignedLocationIds: string[];
}

/**
 * Assert that the user's role has the required permission token, raising ForbiddenError if not.
 */
export function assertPermission(user: UserSessionContext, permission: Permission): void {
  if (!hasPermission(user.role, permission)) {
    throw new ForbiddenError(
      `Access Denied: Role '${user.role}' lacks required permission '${permission}'. Ask an administrator if you need access.`
    );
  }
}

/**
 * Assert that the user's role is within the allowed roles array.
 */
export function assertRole(user: UserSessionContext, allowedRoles: Role[]): void {
  if (!allowedRoles.includes(user.role)) {
    throw new ForbiddenError(
      "You don't have permission to do that. Ask an administrator if you need access."
    );
  }
}
