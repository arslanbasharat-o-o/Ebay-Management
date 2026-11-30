/** The roles assignable to application users. */
export const ROLES = {
  DEVELOPER: "DEVELOPER",
  ADMIN: "ADMIN",
  MANAGER: "MANAGER",
  WAREHOUSE_STAFF: "WAREHOUSE_STAFF",
  EBAY_STAFF: "EBAY_STAFF",
  LABEL_CREATOR: "LABEL_CREATOR",
  VIEW_ONLY: "VIEW_ONLY",
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];
export const ALL_ROLES: Role[] = Object.values(ROLES);
export const DEVELOPER_OWNER_EMAIL = "arslan@txparts.com";
export const ASSIGNABLE_ROLES: Role[] = ALL_ROLES.filter((role) => role !== ROLES.DEVELOPER);

export function canAssignDeveloperRole(email?: string | null): boolean {
  return typeof email === "string" && email.trim().toLowerCase() === DEVELOPER_OWNER_EMAIL;
}

export function isRole(value: string): value is Role {
  return (ALL_ROLES as readonly string[]).includes(value);
}

export function normalizeUserRoles(
  primaryRole?: string | null,
  roles?: readonly string[] | null
): Role[] {
  const unique = new Set<Role>();
  if (Array.isArray(roles)) {
    for (const candidate of roles) {
      if (typeof candidate === "string" && isRole(candidate)) unique.add(candidate);
    }
  }
  if (unique.size === 0 && typeof primaryRole === "string" && isRole(primaryRole)) {
    unique.add(primaryRole);
  }
  return [...unique];
}

export const ROLE_LABELS: Record<Role, string> = {
  DEVELOPER: "Developer",
  ADMIN: "Admin",
  MANAGER: "Manager",
  WAREHOUSE_STAFF: "Warehouse Staff",
  EBAY_STAFF: "eBay Staff",
  LABEL_CREATOR: "Label Creator",
  VIEW_ONLY: "View Only",
};
export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  DEVELOPER: "Full VVIP developer access across every module, permission, diagnostic, and setting.",
  ADMIN: "Full access to every module, user, permission, and setting.",
  MANAGER: "Manage daily operations, inventory, staff workflows, and reports.",
  WAREHOUSE_STAFF: "Check in, inspect, pick, pack, and ship items.",
  EBAY_STAFF: "Manage eBay returns, orders, and related sales information.",
  LABEL_CREATOR: "View shipments awaiting labels and create or upload carrier shipping labels.",
  VIEW_ONLY: "View permitted information without changing records.",
};

/** Fine-grained capabilities checked by both UI and server routes. */
export const PERMISSIONS = {
  RMA_CREATE: "RMA_CREATE",
  RMA_ACCEPT: "RMA_ACCEPT",
  RMA_VIEW: "RMA_VIEW",
  RMA_UPDATE: "RMA_UPDATE",
  RMA_DELETE: "RMA_DELETE",
  RMA_TRANSITION: "RMA_TRANSITION",
  RMA_CANCEL: "RMA_CANCEL",
  RMA_VIEW_ALL_ACCOUNTS: "RMA_VIEW_ALL_ACCOUNTS",
  RMA_OVERRIDE_DUPLICATE: "RMA_OVERRIDE_DUPLICATE",
  RMA_CANCEL_AFTER_RECEIPT: "RMA_CANCEL_AFTER_RECEIPT",
  RMA_PROCESS: "RMA_PROCESS",
  RECEIVING_VIEW: "RECEIVING_VIEW",
  RECEIVING_CONFIRM: "RECEIVING_CONFIRM",
  RECEIVING_LOG_DISCREPANCY: "RECEIVING_LOG_DISCREPANCY",
  INSPECTION_VIEW: "INSPECTION_VIEW",
  INSPECTION_EXECUTE: "INSPECTION_EXECUTE",
  INSPECTION_RECOMMEND: "INSPECTION_RECOMMEND",
  DISPOSITION_VIEW: "DISPOSITION_VIEW",
  DISPOSITION_PROPOSE: "DISPOSITION_PROPOSE",
  DISPOSITION_APPROVE: "DISPOSITION_APPROVE",
  CAN_APPROVE_SCRAP: "CAN_APPROVE_SCRAP",
  INVENTORY_VIEW: "INVENTORY_VIEW",
  INVENTORY_VIEW_STOCK: "INVENTORY_VIEW_STOCK",
  INVENTORY_MOVE: "INVENTORY_MOVE",
  INVENTORY_MARK_ITEM_ID: "INVENTORY_MARK_ITEM_ID",
  INVENTORY_ADJUST: "INVENTORY_ADJUST",
  INVENTORY_COST_VIEW: "INVENTORY_COST_VIEW",
  INVENTORY_PRICE_MANAGE: "INVENTORY_PRICE_MANAGE",
  INVENTORY_PUTAWAY: "INVENTORY_PUTAWAY",
  INVENTORY_VIEW_LEDGER: "INVENTORY_VIEW_LEDGER",
  SHIPPING_VIEW: "SHIPPING_VIEW",
  SHIPPING_CREATE_ORDER: "SHIPPING_CREATE_ORDER",
  SHIPPING_PICK: "SHIPPING_PICK",
  SHIPPING_PACK: "SHIPPING_PACK",
  SHIPPING_CREATE_LABEL: "SHIPPING_CREATE_LABEL",
  SHIPPING_DISPATCH: "SHIPPING_DISPATCH",
  SHIPPING_CANCEL: "SHIPPING_CANCEL",
  EBAY_ACCOUNT_MANAGE: "EBAY_ACCOUNT_MANAGE",
  EBAY_ACCOUNT_VIEW: "EBAY_ACCOUNT_VIEW",
  VENDOR_MANAGE: "VENDOR_MANAGE",
  VENDOR_VIEW: "VENDOR_VIEW",
  LOCATION_MANAGE: "LOCATION_MANAGE",
  LOCATION_VIEW: "LOCATION_VIEW",
  USER_MANAGE: "USER_MANAGE",
  USER_VIEW: "USER_VIEW",
  AUDIT_LOG_VIEW: "AUDIT_LOG_VIEW",
  NOTIFICATION_MANAGE: "NOTIFICATION_MANAGE",
  REPORT_VIEW_ALL: "REPORT_VIEW_ALL",
  REPORT_VIEW_SCOPED: "REPORT_VIEW_SCOPED",
  REPORT_EXPORT: "REPORT_EXPORT",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const PERMISSION_GROUPS: { label: string; permissions: Permission[] }[] = [
  {
    label: "Returns",
    permissions: [
      PERMISSIONS.RMA_CREATE, PERMISSIONS.RMA_VIEW, PERMISSIONS.RMA_UPDATE,
      PERMISSIONS.RMA_ACCEPT,
      PERMISSIONS.RMA_DELETE, PERMISSIONS.RMA_TRANSITION, PERMISSIONS.RMA_CANCEL,
      PERMISSIONS.RMA_CANCEL_AFTER_RECEIPT, PERMISSIONS.RMA_PROCESS,
      PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS, PERMISSIONS.RMA_OVERRIDE_DUPLICATE,
    ],
  },
  {
    label: "Check in",
    permissions: [PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.RECEIVING_CONFIRM, PERMISSIONS.RECEIVING_LOG_DISCREPANCY],
  },
  {
    label: "Item checks",
    permissions: [PERMISSIONS.INSPECTION_VIEW, PERMISSIONS.INSPECTION_EXECUTE, PERMISSIONS.INSPECTION_RECOMMEND],
  },
  {
    label: "Processing",
    permissions: [PERMISSIONS.DISPOSITION_VIEW, PERMISSIONS.DISPOSITION_PROPOSE, PERMISSIONS.DISPOSITION_APPROVE, PERMISSIONS.CAN_APPROVE_SCRAP],
  },
  {
    label: "Inventory",
    permissions: [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW_STOCK, PERMISSIONS.INVENTORY_MOVE, PERMISSIONS.INVENTORY_MARK_ITEM_ID, PERMISSIONS.INVENTORY_ADJUST, PERMISSIONS.INVENTORY_COST_VIEW, PERMISSIONS.INVENTORY_PRICE_MANAGE, PERMISSIONS.INVENTORY_PUTAWAY, PERMISSIONS.INVENTORY_VIEW_LEDGER],
  },
  {
    label: "Shipping",
    permissions: [
      PERMISSIONS.SHIPPING_VIEW,
      PERMISSIONS.SHIPPING_CREATE_ORDER,
      PERMISSIONS.SHIPPING_PICK,
      PERMISSIONS.SHIPPING_PACK,
      PERMISSIONS.SHIPPING_CREATE_LABEL,
      PERMISSIONS.SHIPPING_DISPATCH,
      PERMISSIONS.SHIPPING_CANCEL,
    ],
  },
  {
    label: "Directories",
    permissions: [PERMISSIONS.EBAY_ACCOUNT_MANAGE, PERMISSIONS.EBAY_ACCOUNT_VIEW, PERMISSIONS.VENDOR_MANAGE, PERMISSIONS.VENDOR_VIEW, PERMISSIONS.LOCATION_MANAGE, PERMISSIONS.LOCATION_VIEW],
  },
  {
    label: "People and reports",
    permissions: [PERMISSIONS.USER_MANAGE, PERMISSIONS.USER_VIEW, PERMISSIONS.AUDIT_LOG_VIEW, PERMISSIONS.NOTIFICATION_MANAGE, PERMISSIONS.REPORT_VIEW_ALL, PERMISSIONS.REPORT_VIEW_SCOPED, PERMISSIONS.REPORT_EXPORT],
  },
];

export const PERMISSION_LABELS: Record<Permission, string> = {
  RMA_CREATE: "Create returns",
  RMA_ACCEPT: "Accept submitted returns",
  RMA_VIEW: "View returns",
  RMA_UPDATE: "Edit return details",
  RMA_DELETE: "Delete returns",
  RMA_TRANSITION: "Update return status",
  RMA_CANCEL: "Cancel returns",
  RMA_VIEW_ALL_ACCOUNTS: "View returns from all accounts",
  RMA_OVERRIDE_DUPLICATE: "Allow duplicate returns",
  RMA_CANCEL_AFTER_RECEIPT: "Cancel after check-in",
  RMA_PROCESS: "Process and complete returns",
  RECEIVING_VIEW: "View check-in work",
  RECEIVING_CONFIRM: "Check in items",
  RECEIVING_LOG_DISCREPANCY: "Record check-in issues",
  INSPECTION_VIEW: "View item checks",
  INSPECTION_EXECUTE: "Check item condition",
  INSPECTION_RECOMMEND: "Recommend processing",
  DISPOSITION_VIEW: "View processing",
  DISPOSITION_PROPOSE: "Choose processing decisions",
  DISPOSITION_APPROVE: "Finalize processing decisions",
  CAN_APPROVE_SCRAP: "Approve items for scrap",
  INVENTORY_VIEW: "View inventory",
  INVENTORY_VIEW_STOCK: "View available stock areas",
  INVENTORY_MOVE: "Move inventory",
  INVENTORY_MARK_ITEM_ID: "Mark eBay item IDs on products",
  INVENTORY_ADJUST: "Adjust inventory counts",
  INVENTORY_COST_VIEW: "View unit costs",
  INVENTORY_PRICE_MANAGE: "Manage product prices",
  INVENTORY_PUTAWAY: "Put items into stock",
  INVENTORY_VIEW_LEDGER: "View inventory history",
  SHIPPING_VIEW: "View shipping work",
  SHIPPING_CREATE_ORDER: "Create shipping orders",
  SHIPPING_PICK: "Pick items for shipping",
  SHIPPING_PACK: "Pack shipments",
  SHIPPING_CREATE_LABEL: "Create and upload shipping labels",
  SHIPPING_DISPATCH: "Mark shipments as sent",
  SHIPPING_CANCEL: "Cancel shipments",
  EBAY_ACCOUNT_MANAGE: "Manage eBay accounts",
  EBAY_ACCOUNT_VIEW: "View eBay accounts",
  VENDOR_MANAGE: "Manage suppliers",
  VENDOR_VIEW: "View suppliers",
  LOCATION_MANAGE: "Manage work areas",
  LOCATION_VIEW: "View work areas",
  USER_MANAGE: "Manage user accounts",
  USER_VIEW: "View user accounts",
  AUDIT_LOG_VIEW: "View activity history",
  NOTIFICATION_MANAGE: "Manage notifications",
  REPORT_VIEW_ALL: "View all reports",
  REPORT_VIEW_SCOPED: "View assigned-account reports",
  REPORT_EXPORT: "Export reports",
};
