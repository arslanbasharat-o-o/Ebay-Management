/**
 * The 8 Canonical Operational Roles in TX Parts Enterprise System
 */
export const ROLES = {
  SUPER_ADMIN: "SUPER_ADMIN",
  OPERATIONS_MANAGER: "OPERATIONS_MANAGER",
  EBAY_ACCOUNT_OPERATOR: "EBAY_ACCOUNT_OPERATOR",
  RECEIVING_OPERATOR: "RECEIVING_OPERATOR",
  INSPECTOR: "INSPECTOR",
  INVENTORY_CONTROLLER: "INVENTORY_CONTROLLER",
  SHIPPING_OPERATOR: "SHIPPING_OPERATOR",
  VIEWER_AUDITOR: "VIEWER_AUDITOR",
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

export const DISPOSITION_PROPOSER_ROLES: Role[] = [
  ROLES.SUPER_ADMIN,
  ROLES.OPERATIONS_MANAGER,
  ROLES.EBAY_ACCOUNT_OPERATOR,
  ROLES.INSPECTOR,
];

export const ALL_ROLES: Role[] = Object.values(ROLES);

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: "Super Administrator",
  OPERATIONS_MANAGER: "Operations Manager",
  EBAY_ACCOUNT_OPERATOR: "eBay Account Operator",
  RECEIVING_OPERATOR: "Receiving Operator",
  INSPECTOR: "Inspector",
  INVENTORY_CONTROLLER: "Inventory Controller",
  SHIPPING_OPERATOR: "Shipping Operator",
  VIEWER_AUDITOR: "Viewer / Auditor",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  SUPER_ADMIN: "Full system administration, user management, and complete operational authority.",
  OPERATIONS_MANAGER: "Operational supervisor authority, scrap approvals, and complete reporting visibility.",
  EBAY_ACCOUNT_OPERATOR: "Manages RMA returns and outbound orders scoped strictly to assigned eBay seller accounts.",
  RECEIVING_OPERATOR: "Warehouse intake, physical receipt confirmation, discrepancy logging, and quarantine intake.",
  INSPECTOR: "Hardware triage, category-specific inspection checklists, defect logging, and disposition recommendations.",
  INVENTORY_CONTROLLER: "Materialized stock balance put-away, internal transfers, cycle count adjustments, and ledger audit.",
  SHIPPING_OPERATOR: "Item-by-item barcode wedge picking, packing, label attachment, and dispatch confirmation.",
  VIEWER_AUDITOR: "Strictly read-only access to records, inventory ledger, compliance audit logs, and reports.",
};

/**
 * 34 Atomic Permission Tokens across all operational domains
 */
export const PERMISSIONS = {
  // --- RMA Management ---
  RMA_CREATE: "RMA_CREATE",
  RMA_VIEW: "RMA_VIEW",
  RMA_UPDATE: "RMA_UPDATE",
  RMA_DELETE: "RMA_DELETE",
  RMA_TRANSITION: "RMA_TRANSITION",
  RMA_VIEW_ALL_ACCOUNTS: "RMA_VIEW_ALL_ACCOUNTS",
  RMA_OVERRIDE_DUPLICATE: "RMA_OVERRIDE_DUPLICATE",

  // --- Physical Receiving ---
  RECEIVING_VIEW: "RECEIVING_VIEW",
  RECEIVING_CONFIRM: "RECEIVING_CONFIRM",
  RECEIVING_LOG_DISCREPANCY: "RECEIVING_LOG_DISCREPANCY",

  // --- Inspection & Grading ---
  INSPECTION_VIEW: "INSPECTION_VIEW",
  INSPECTION_EXECUTE: "INSPECTION_EXECUTE",
  INSPECTION_RECOMMEND: "INSPECTION_RECOMMEND",

  // --- Disposition Approvals & Scrap ---
  DISPOSITION_VIEW: "DISPOSITION_VIEW",
  DISPOSITION_APPROVE: "DISPOSITION_APPROVE",
  CAN_APPROVE_SCRAP: "CAN_APPROVE_SCRAP", // Dedicated authorized approver rule

  // --- Inventory Ledger & Balances ---
  INVENTORY_VIEW: "INVENTORY_VIEW",
  INVENTORY_MOVE: "INVENTORY_MOVE",
  INVENTORY_ADJUST: "INVENTORY_ADJUST",
  INVENTORY_PUTAWAY: "INVENTORY_PUTAWAY",
  INVENTORY_VIEW_LEDGER: "INVENTORY_VIEW_LEDGER",

  // --- Outbound Warehouse Shipping ---
  SHIPPING_VIEW: "SHIPPING_VIEW",
  SHIPPING_CREATE_ORDER: "SHIPPING_CREATE_ORDER",
  SHIPPING_PICK: "SHIPPING_PICK",
  SHIPPING_PACK: "SHIPPING_PACK",
  SHIPPING_DISPATCH: "SHIPPING_DISPATCH",
  SHIPPING_CANCEL: "SHIPPING_CANCEL",

  // --- Master Data & Directories ---
  EBAY_ACCOUNT_MANAGE: "EBAY_ACCOUNT_MANAGE",
  EBAY_ACCOUNT_VIEW: "EBAY_ACCOUNT_VIEW",
  VENDOR_MANAGE: "VENDOR_MANAGE",
  VENDOR_VIEW: "VENDOR_VIEW",
  LOCATION_MANAGE: "LOCATION_MANAGE",
  LOCATION_VIEW: "LOCATION_VIEW",

  // --- Administration & Security ---
  USER_MANAGE: "USER_MANAGE",
  USER_VIEW: "USER_VIEW",
  AUDIT_LOG_VIEW: "AUDIT_LOG_VIEW",

  // --- Reporting ---
  REPORT_VIEW_ALL: "REPORT_VIEW_ALL",
  REPORT_VIEW_SCOPED: "REPORT_VIEW_SCOPED",
  REPORT_EXPORT: "REPORT_EXPORT",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
