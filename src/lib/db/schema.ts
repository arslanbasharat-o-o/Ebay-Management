import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  index,
  unique,
  uuid,
  jsonb,
  pgEnum,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { SHIPMENT_STATUSES } from "@/lib/shipping/states";
import { RMA_STATUSES } from "@/lib/rma/states";
import {
  INVENTORY_STATES,
  MOVEMENT_TYPES,
  MOVEMENT_REFERENCE_TYPES,
} from "@/lib/inventory/states";
import { DISPOSITION_APPROVAL_STATUSES } from "@/lib/disposition/states";

/**
 * 12-State RMA Return Lifecycle State Machine
 */
export const rmaStatusEnum = pgEnum("rma_status_enum", RMA_STATUSES);

/**
 * Where a return goes after intake: our warehouse, straight to a supplier,
 * or it was already disposed of before it was logged.
 */
export const rmaIntakePathEnum = pgEnum("rma_intake_path_enum", [
  "WAREHOUSE",
  "SUPPLIER",
  "DISPOSED",
]);

/**
 * RMA Operational Priority Levels
 */
export const rmaPriorityEnum = pgEnum("rma_priority_enum", [
  "LOW",
  "NORMAL",
  "HIGH",
  "URGENT",
]);

/**
 * Product Appearance & Cosmetic Condition Grading
 */
export const cosmeticGradeEnum = pgEnum("cosmetic_grade_enum", [
  "GRADE_A",
  "GRADE_B",
  "GRADE_C",
  "DEFECTIVE",
  "UNTESTED",
]);

/**
 * Product Functional Status
 */
export const functionalStatusEnum = pgEnum("functional_status_enum", [
  "PASS",
  "FAIL",
  "PARTIAL_FAIL",
  "UNTESTED",
]);

/**
 * Warehouse Intake Package Physical Condition
 */
export const packageConditionEnum = pgEnum("package_condition_enum", [
  "INTACT",
  "DAMAGED",
  "TORN",
  "OPENED_TAPED",
  "WATER_DAMAGE",
  "OTHER",
]);

/**
 * Warehouse Facility Physical Zones
 */
export const warehouseZoneEnum = pgEnum("warehouse_zone_enum", [
  "RECEIVING",
  "INSPECTION",
  "AVAILABLE_STOCK",
  "REPAIR",
  "VENDOR_RETURNS",
  "SCRAP",
  "HOLD",
  "SHIPPING",
]);

/**
 * Warehouse Location Types
 */
export const locationTypeEnum = pgEnum("location_type_enum", [
  "RECEIVING",
  "INSPECTION",
  "AVAILABLE_STOCK",
  "REPAIR",
  "VENDOR_RETURNS",
  "SCRAP",
  "HOLD",
  "SHIPPING_DISPATCH",
]);

/**
 * 9 Authoritative Immutable Inventory States
 */
export const inventoryStateEnum = pgEnum("inventory_state_enum", INVENTORY_STATES);

/**
 * 13 Authoritative Inventory Transaction Ledger Movement Types
 */
export const movementTypeEnum = pgEnum("movement_type_enum", MOVEMENT_TYPES);

/**
 * Source Reference Domain for Inventory Ledger Audit Links
 */
export const movementReferenceTypeEnum = pgEnum(
  "movement_reference_type_enum",
  MOVEMENT_REFERENCE_TYPES
);

/**
 * 6 Split Disposition Routing Channels
 */
export const dispositionChannelEnum = pgEnum("disposition_channel_enum", [
  "RESTOCK",
  "RELIST",
  "RETURN_TO_VENDOR",
  "REPAIR",
  "SCRAP",
  "HOLD",
]);

/**
 * Split Disposition Approval Review Status
 */
export const dispositionApprovalStatusEnum = pgEnum(
  "disposition_approval_status_enum",
  DISPOSITION_APPROVAL_STATUSES
);

/**
 * Shipping & Return Logistics Carriers
 */
export const carrierEnum = pgEnum("carrier_enum", [
  "USPS",
  "UPS",
  "FEDEX",
  "DHL",
  "OTHER",
]);

/**
 * Outbound Warehouse Shipment Order Lifecycle Status
 */
export const shipmentStatusEnum = pgEnum("shipment_status_enum", SHIPMENT_STATUSES);

export const shipmentPurposeEnum = pgEnum("shipment_purpose_enum", [
  "ORDER",
  "SUPPLIER_RETURN",
  "GIFT",
]);

/**
 * Incoming Stock Bulk Shipment Statuses
 */
export const inboundStockShipmentStatusEnum = pgEnum("inbound_stock_shipment_status_enum", [
  "PENDING",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "CANCELLED",
]);

/**
 * Supplier Return & Refund Decision Statuses
 */
export const supplierRefundStatusEnum = pgEnum("supplier_refund_status_enum", [
  "PENDING",
  "APPROVED_FULL",
  "APPROVED_PARTIAL",
  "REPLACEMENT",
  "REJECTED",
]);

/**
 * Object Storage Attachment Categories (Private S3)
 */
export const attachmentCategoryEnum = pgEnum("attachment_category_enum", [
  "RETURN_LABEL",
  "CARRIER_LABEL",
  "RECEIVING_PHOTO",
  "DEFECT_PHOTO",
  "PACKING_PHOTO",
  "OTHER",
]);

/**
 * Warehouse Intake Line Discrepancy Classification
 */
export const discrepancyTypeEnum = pgEnum("discrepancy_type_enum", [
  "NONE",
  "SHORT",
  "OVER",
  "WRONG_ITEM",
  "DAMAGED_IN_TRANSIT",
]);

/**
 * Core User Table extended with Enterprise RBAC & Security Fields
 */
export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    image: text("image"),
    role: text("role").notNull().default("VIEW_ONLY"),
    roles: text("roles").array().notNull().default(sql`ARRAY['VIEW_ONLY']::text[]`),
    status: text("status").notNull().default("ACTIVE"),
    sessionVersion: integer("session_version").notNull().default(1),
    twoFactorEnabled: boolean("two_factor_enabled").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("ck_users_role", sql`${table.role} in ('DEVELOPER', 'ADMIN', 'MANAGER', 'WAREHOUSE_STAFF', 'EBAY_STAFF', 'LABEL_CREATOR', 'VIEW_ONLY')`),
    check(
      "ck_users_roles",
      sql`cardinality(${table.roles}) >= 1 AND ${table.roles} <@ ARRAY['DEVELOPER', 'ADMIN', 'MANAGER', 'WAREHOUSE_STAFF', 'EBAY_STAFF', 'LABEL_CREATOR', 'VIEW_ONLY']::text[]`
    ),
    index("idx_users_email").on(table.email),
    index("idx_users_status").on(table.status),
    index("idx_users_role").on(table.role),
  ]
);

/** Explicit per-user grants or restrictions layered over the role defaults. */
export const userPermissionOverrides = pgTable(
  "user_permission_overrides",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
    effect: text("effect").notNull(),
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("uq_user_permission_override").on(table.userId, table.permission),
    check("ck_user_permission_override_effect", sql`${table.effect} in ('GRANT', 'REVOKE')`),
    index("idx_user_permission_overrides_user_id").on(table.userId),
  ]
);

/**
 * Better Auth Sessions Table
 */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("idx_sessions_user_id").on(table.userId),
    index("idx_sessions_token").on(table.token),
    index("idx_sessions_expires_at").on(table.expiresAt),
  ]
);

/**
 * Better Auth Credentials / Accounts Table
 */
export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_accounts_user_id").on(table.userId),
    index("idx_accounts_provider").on(table.providerId, table.accountId),
  ]
);

/**
 * Better Auth Verification Tokens
 */
export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [index("idx_verifications_identifier").on(table.identifier)]
);

/**
 * Better Auth Two-Factor Table (TOTP Secret and Hashed Backup Codes)
 */
export const twoFactorTable = pgTable(
  "two_factors",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" })
      .unique(),
    verified: boolean("verified").default(true).notNull(),
    failedVerificationCount: integer("failed_verification_count").default(0).notNull(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_two_factors_user_id").on(table.userId),
    index("idx_two_factors_secret").on(table.secret),
  ]
);

/**
 * Better Auth Passkeys Table (WebAuthn credentials)
 */
export const passkeys = pgTable(
  "passkeys",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    aaguid: text("aaguid"),
  },
  (table) => [
    index("idx_passkeys_user_id").on(table.userId),
    index("idx_passkeys_credential_id").on(table.credentialID),
  ]
);

/**
 * eBay Seller Accounts
 */
export const ebayAccounts = pgTable(
  "ebay_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountName: text("account_name").notNull().unique(),
    accountCode: text("account_code").notNull().unique(),
    sellerUsername: text("seller_username").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_ebay_accounts_name").on(table.accountName),
    index("idx_ebay_accounts_code").on(table.accountCode),
  ]
);

/**
 * User-to-eBay Account Assignments (Account Scoping)
 */
export const userEbayAccountAssignments = pgTable(
  "user_ebay_account_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ebayAccountId: uuid("ebay_account_id")
      .notNull()
      .references(() => ebayAccounts.id, { onDelete: "cascade" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).defaultNow().notNull(),
    assignedBy: text("assigned_by").notNull(),
  },
  (table) => [
    unique("uq_user_ebay_assignment").on(table.userId, table.ebayAccountId),
    index("idx_user_ebay_user_id").on(table.userId),
    index("idx_user_ebay_account_id").on(table.ebayAccountId),
  ]
);

/**
 * Warehouse Locations (Dock, Inspection, Storage Bins, Repair, Vendor Returns, Scrap, Shipping)
 */
export const warehouseLocations = pgTable(
  "warehouse_locations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    zone: text("zone").notNull(),
    locationType: text("location_type").notNull(),
    barcode: text("barcode").notNull().unique(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_warehouse_locations_code").on(table.code),
    index("idx_warehouse_locations_barcode").on(table.barcode),
    index("idx_warehouse_locations_type").on(table.locationType),
  ]
);

/**
 * User-to-Warehouse Location Assignments (Location Scoping)
 */
export const userWarehouseLocationAssignments = pgTable(
  "user_warehouse_location_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    warehouseLocationId: uuid("warehouse_location_id")
      .notNull()
      .references(() => warehouseLocations.id, { onDelete: "cascade" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).defaultNow().notNull(),
    assignedBy: text("assigned_by").notNull(),
  },
  (table) => [
    unique("uq_user_warehouse_location").on(table.userId, table.warehouseLocationId),
    index("idx_user_loc_user_id").on(table.userId),
    index("idx_user_loc_location_id").on(table.warehouseLocationId),
  ]
);

/**
 * External Vendors Directory
 */
export const externalVendors = pgTable(
  "external_vendors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    vendorName: text("vendor_name").notNull(),
    vendorCode: text("vendor_code").notNull().unique(),
    contactPerson: text("contact_person").notNull(),
    contactEmail: text("contact_email").notNull(),
    contactPhone: text("contact_phone").notNull(),
    address: text("address").notNull(),
    rmaPolicyNotes: text("rma_policy_notes"),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_external_vendors_code").on(table.vendorCode),
    index("idx_external_vendors_name").on(table.vendorName),
  ]
);

/**
 * Authoritative Append-Only Audit Trail (Immutability enforced via DB Trigger)
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorId: text("actor_id").notNull(),
    actorEmail: text("actor_email").notNull(),
    actorRole: text("actor_role").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    oldValues: jsonb("old_values"),
    newValues: jsonb("new_values"),
    diff: jsonb("diff"),
    metadata: jsonb("metadata"),
    requestIp: text("request_ip").notNull(),
    userAgent: text("user_agent").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_audit_logs_actor_id").on(table.actorId),
    index("idx_audit_logs_action").on(table.action),
    index("idx_audit_logs_entity").on(table.entityType, table.entityId),
    index("idx_audit_logs_created_at").on(table.createdAt),
  ]
);

/**
 * Sequential RMA Number Generator Table (Year Partitioned Row Lock Target)
 */
export const rmaSequences = pgTable(
  "rma_sequences",
  {
    year: integer("year").primaryKey(),
    lastSequence: integer("last_sequence").default(0).notNull(),
    lastNumber: integer("last_number").generatedAlwaysAs(sql`"last_sequence"`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("chk_rma_sequences_year_range", sql`${table.year} >= 2000 AND ${table.year} <= 2100`),
    check("chk_rma_sequences_non_negative", sql`${table.lastSequence} >= 0`),
  ]
);

/**
 * Sequential Outbound Shipment Number Generator Table (Year Partitioned Row Lock Target)
 */
export const shipmentSequences = pgTable(
  "shipment_sequences",
  {
    year: integer("year").primaryKey(),
    lastSequence: integer("last_sequence").default(0).notNull(),
    lastNumber: integer("last_number").generatedAlwaysAs(sql`"last_sequence"`),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("chk_shipment_sequences_year_range", sql`${table.year} >= 2000 AND ${table.year} <= 2100`),
    check("chk_shipment_sequences_non_negative", sql`${table.lastSequence} >= 0`),
  ]
);

/**
 * Core RMA Return Records
 */
export const rmaRecords = pgTable(
  "rma_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rmaNumber: text("rma_number").notNull().unique(), // e.g. RMA-2026-000001
    sequenceYear: integer("sequence_year").references(() => rmaSequences.year, { onDelete: "restrict" }),
    sequenceNumber: integer("sequence_number"),
    ebayAccountId: uuid("ebay_account_id")
      .notNull()
      .references(() => ebayAccounts.id),
    returnRequestId: text("return_request_id").notNull(),
    orderId: text("order_id").notNull(),
    buyerUsername: text("buyer_username").notNull(),
    buyerName: text("buyer_name"),
    buyerEmail: text("buyer_email"),
    carrier: carrierEnum("carrier"),
    trackingNumber: text("tracking_number"),
    trackingStatus: text("tracking_status"),
    trackingStatusDetail: text("tracking_status_detail"),
    trackingEventAt: timestamp("tracking_event_at", { withTimezone: true }),
    trackingUpdatedAt: timestamp("tracking_updated_at", { withTimezone: true }),
    trackingRegisteredAt: timestamp("tracking_registered_at", { withTimezone: true }),
    trackingRegistrationError: text("tracking_registration_error"),
    inspectionLocationId: uuid("inspection_location_id").references(() => warehouseLocations.id, {
      onDelete: "set null",
    }),
    status: rmaStatusEnum("status").default("DRAFT").notNull(),
    priority: rmaPriorityEnum("priority").default("NORMAL").notNull(),
    intakePath: rmaIntakePathEnum("intake_path").default("WAREHOUSE").notNull(),
    supplierName: text("supplier_name"),
    supplierDecision: text("supplier_decision"),
    pathNotes: text("path_notes"),
    reasonCategory: text("reason_category").notNull(),
    buyerComments: text("buyer_comments"),
    internalNotes: text("internal_notes"),
    duplicateWarningFlag: boolean("duplicate_warning_flag").default(false).notNull(),
    duplicateResolutionNotes: text("duplicate_resolution_notes"),
    isArchived: boolean("is_archived").default(false).notNull(),
    labelAttachmentId: uuid("label_attachment_id"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // One return request ID per account.
    unique("uq_account_return_request").on(table.ebayAccountId, table.returnRequestId),
    // Search indexes
    index("idx_rma_number").on(table.rmaNumber),
    index("idx_rma_account_id").on(table.ebayAccountId),
    index("idx_rma_order_id").on(table.orderId),
    index("idx_rma_return_request").on(table.returnRequestId),
    index("idx_rma_tracking").on(table.trackingNumber),
    index("idx_rma_inspection_location_id").on(table.inspectionLocationId),
    index("idx_rma_status").on(table.status),
    index("idx_rma_tracking_due").on(table.status, table.trackingUpdatedAt),
    index("idx_rma_archived").on(table.isArchived),
    index("idx_rma_buyer_user").on(table.buyerUsername),
    index("idx_rma_created_at").on(table.createdAt),
    check("chk_rma_number_format", sql`${table.rmaNumber} ~ '^RMA-[0-9]{4}-[0-9]{6,}$'`),
  ]
);

export const rmaTrackingEvents = pgTable(
  "rma_tracking_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rmaId: uuid("rma_id")
      .notNull()
      .references(() => rmaRecords.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("INTERNAL"),
    providerEventKey: text("provider_event_key").notNull().unique(),
    carrier: text("carrier"),
    status: text("status").notNull(),
    subStatus: text("sub_status"),
    description: text("description"),
    location: text("location"),
    eventAt: timestamp("event_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    index("idx_rma_tracking_event_rma").on(table.rmaId, table.eventAt),
    index("idx_rma_tracking_event_received").on(table.receivedAt),
  ]
);

/**
 * Multi-Line Product Details for RMA Returns
 */
export const rmaLineItems = pgTable(
  "rma_line_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rmaId: uuid("rma_id")
      .notNull()
      .references(() => rmaRecords.id, { onDelete: "cascade" }),
    lineNumber: integer("line_number").notNull(),
    sku: text("sku").notNull(),
    itemId: text("item_id"), // eBay Item ID
    inventoryProductId: uuid("inventory_product_id").references(
      () => inventoryProducts.id,
      { onDelete: "set null" }
    ),
    title: text("title").notNull(),
    itemPriceCents: integer("item_price_cents"),
    isSerialized: boolean("is_serialized").default(true).notNull(),
    expectedQuantity: integer("expected_quantity").notNull(),
    receivedQuantity: integer("received_quantity").default(0).notNull(),
    restockedQuantity: integer("restocked_quantity").default(0).notNull(),
    relistedQuantity: integer("relisted_quantity").default(0).notNull(),
    returnedQuantity: integer("returned_quantity").default(0).notNull(),
    repairedQuantity: integer("repaired_quantity").default(0).notNull(),
    scrappedQuantity: integer("scrapped_quantity").default(0).notNull(),
    holdQuantity: integer("hold_quantity").default(0).notNull(),
    lineNotes: text("line_notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("uq_rma_line_number").on(table.rmaId, table.lineNumber),
    index("idx_rma_line_rma_id").on(table.rmaId),
    index("idx_rma_line_sku").on(table.sku),
    index("idx_rma_line_item_id").on(table.itemId),
    index("idx_rma_line_inventory_product").on(table.inventoryProductId),
    // Check constraints: Positive expected, non-negative quantities
    check("chk_line_expected_gt_zero", sql`${table.expectedQuantity} > 0`),
    check("chk_line_item_price_non_negative", sql`${table.itemPriceCents} IS NULL OR ${table.itemPriceCents} >= 0`),
    check("chk_line_received_gte_zero", sql`${table.receivedQuantity} >= 0`),
    check("chk_line_restocked_gte_zero", sql`${table.restockedQuantity} >= 0`),
    check("chk_line_relisted_gte_zero", sql`${table.relistedQuantity} >= 0`),
    check("chk_line_returned_gte_zero", sql`${table.returnedQuantity} >= 0`),
    check("chk_line_repaired_gte_zero", sql`${table.repairedQuantity} >= 0`),
    check("chk_line_scrapped_gte_zero", sql`${table.scrappedQuantity} >= 0`),
    check("chk_line_hold_gte_zero", sql`${table.holdQuantity} >= 0`),
  ]
);

/**
 * Append-Only RMA Lifecycle State Transition History
 */
export const rmaStatusHistory = pgTable(
  "rma_status_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rmaId: uuid("rma_id")
      .notNull()
      .references(() => rmaRecords.id, { onDelete: "cascade" }),
    oldStatus: rmaStatusEnum("old_status"),
    newStatus: rmaStatusEnum("new_status").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    reason: text("reason").notNull(),
    notes: text("notes"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_rma_status_hist_rma").on(table.rmaId),
    index("idx_rma_status_hist_actor").on(table.actorId),
    index("idx_rma_status_hist_created").on(table.createdAt),
  ]
);

/**
 * Warehouse Physical Receiving Confirmation Sessions
 */
export const physicalReceivingSessions = pgTable(
  "physical_receiving_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rmaId: uuid("rma_id")
      .notNull()
      .references(() => rmaRecords.id),
    receivedBy: text("received_by")
      .notNull()
      .references(() => users.id),
    packageCount: integer("package_count").notNull(),
    packageCondition: packageConditionEnum("package_condition").notNull(),
    carrier: carrierEnum("carrier"),
    deliveryTrackingNumber: text("delivery_tracking_number"),
    receivingLocationId: uuid("receiving_location_id")
      .notNull()
      .references(() => warehouseLocations.id),
    receivingNotes: text("receiving_notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_rcv_session_rma").on(table.rmaId),
    index("idx_rcv_session_receiver").on(table.receivedBy),
    index("idx_rcv_session_tracking").on(table.deliveryTrackingNumber),
    index("idx_rcv_session_created").on(table.createdAt),
    check("chk_rcv_pkg_count_gt_zero", sql`${table.packageCount} > 0`),
  ]
);

/**
 * Line Items Physically Received with Discrepancy Tracking
 */
export const physicalReceivingItems = pgTable(
  "physical_receiving_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    receivingSessionId: uuid("receiving_session_id")
      .notNull()
      .references(() => physicalReceivingSessions.id, { onDelete: "cascade" }),
    rmaLineItemId: uuid("rma_line_item_id")
      .notNull()
      .references(() => rmaLineItems.id),
    quantityExpected: integer("quantity_expected").notNull(),
    quantityReceived: integer("quantity_received").notNull(),
    quantityDiscrepancy: integer("quantity_discrepancy").default(0).notNull(), // received - expected
    discrepancyType: discrepancyTypeEnum("discrepancy_type").default("NONE").notNull(),
    discrepancyReason: text("discrepancy_reason"),
    conditionNotes: text("condition_notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_rcv_item_session").on(table.receivingSessionId),
    index("idx_rcv_item_line").on(table.rmaLineItemId),
    check("chk_rcv_item_qty_gte_zero", sql`${table.quantityReceived} >= 0`),
  ]
);

/**
 * General Product Inspection Sessions
 */
export const inspectionSessions = pgTable(
  "inspection_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rmaLineItemId: uuid("rma_line_item_id")
      .notNull()
      .references(() => rmaLineItems.id),
    inspectorId: text("inspector_id")
      .notNull()
      .references(() => users.id),
    skuVerified: boolean("sku_verified"),
    itemIdVerified: boolean("item_id_verified"),
    serialVerified: boolean("serial_verified"),
    appearanceGrade: cosmeticGradeEnum("appearance_grade").notNull(),
    functionalStatus: functionalStatusEnum("functional_status").notNull(),
    functionalTestPassed: boolean("functional_test_passed").default(false).notNull(),
    inspectionDetails: jsonb("inspection_details").$type<Record<string, unknown>>().default({}).notNull(),
    recommendedDisposition: dispositionChannelEnum("recommended_disposition"),
    inspectorNotes: text("inspector_notes"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_insp_line_item").on(table.rmaLineItemId),
    index("idx_insp_inspector").on(table.inspectorId),
    index("idx_insp_grade").on(table.appearanceGrade),
  ]
);

/**
 * Split Disposition Approvals (Enforces Separation of Duties: Inspector != Approver)
 */
export const dispositionApprovals = pgTable(
  "disposition_approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rmaId: uuid("rma_id")
      .notNull()
      .references(() => rmaRecords.id),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => users.id),
    approvedBy: text("approved_by").references(() => users.id),
    status: dispositionApprovalStatusEnum("status").default("PENDING").notNull(),
    rejectionReason: text("rejection_reason"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_disp_appr_rma").on(table.rmaId),
    index("idx_disp_appr_status").on(table.status),
    index("idx_disp_appr_requester").on(table.requestedBy),
    index("idx_disp_appr_approver").on(table.approvedBy),
  ]
);

/**
 * Split Disposition Items Matrix (6 Distribution Channels)
 */
export const dispositionItems = pgTable(
  "disposition_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    dispositionApprovalId: uuid("disposition_approval_id")
      .notNull()
      .references(() => dispositionApprovals.id, { onDelete: "cascade" }),
    rmaLineItemId: uuid("rma_line_item_id")
      .notNull()
      .references(() => rmaLineItems.id),
    serializedUnitId: uuid("serialized_unit_id").references(() => serializedUnits.id),
    dispositionChannel: dispositionChannelEnum("disposition_channel").notNull(),
    quantity: integer("quantity").notNull(),
    targetInventoryState: inventoryStateEnum("target_inventory_state").notNull(),
    targetLocationId: uuid("target_location_id")
      .notNull()
      .references(() => warehouseLocations.id),
    conditionGrade: cosmeticGradeEnum("condition_grade"),
    // Channel-specific routing metadata
    relistEbayAccountId: uuid("relist_ebay_account_id").references(() => ebayAccounts.id),
    relistNewItemId: text("relist_new_item_id"),
    relistPriceCents: integer("relist_price_cents"),
    vendorId: uuid("vendor_id").references(() => externalVendors.id),
    vendorRmaNumber: text("vendor_rma_number"),
    vendorTrackingNumber: text("vendor_tracking_number"),
    repairWorkOrderId: text("repair_work_order_id"),
    repairTechnicianId: text("repair_technician_id"),
    scrapAuthorizedBy: text("scrap_authorized_by").references(() => users.id), // Dedicated scrap approver
    scrapReason: text("scrap_reason"),
    holdReason: text("hold_reason"),
    // Execution state
    isExecuted: boolean("is_executed").default(false).notNull(),
    executedBy: text("executed_by").references(() => users.id),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    inventoryMovementId: uuid("inventory_movement_id"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_disp_item_appr").on(table.dispositionApprovalId),
    index("idx_disp_item_line").on(table.rmaLineItemId),
    index("idx_disp_item_channel").on(table.dispositionChannel),
    index("idx_disp_item_executed").on(table.isExecuted),
    index("idx_disp_item_vendor_rma").on(table.vendorRmaNumber),
    check("chk_disp_item_qty_gt_zero", sql`${table.quantity} > 0`),
  ]
);

/**
 * Materialized Inventory Balances Cache (Fast O(1) balance check with row-locking)
 */
export const inventoryBalances = pgTable(
  "inventory_balances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sku: text("sku").notNull(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => warehouseLocations.id),
    state: inventoryStateEnum("state").notNull(),
    quantityOnHand: integer("quantity_on_hand").default(0).notNull(),
    quantityAllocated: integer("quantity_allocated").default(0).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Unique composite key guarantees single balance tuple for row locking
    unique("uq_sku_location_state").on(table.sku, table.locationId, table.state),
    index("idx_balance_sku").on(table.sku),
    index("idx_balance_location").on(table.locationId),
    index("idx_balance_state").on(table.state),
    // Critical engine-level check constraints preventing negative inventory balances
    check("chk_balance_on_hand_gte_zero", sql`${table.quantityOnHand} >= 0`),
    check("chk_balance_allocated_gte_zero", sql`${table.quantityAllocated} >= 0`),
    check(
      "chk_balance_allocated_lte_on_hand",
      sql`${table.quantityAllocated} <= ${table.quantityOnHand}`
    ),
  ]
);

/**
 * Product catalog displayed in Inventory. Quantities remain authoritative in
 * the inventory movement ledger and its materialized balance table.
 */
export const inventoryProducts = pgTable(
  "inventory_products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sku: text("sku").notNull().unique(),
    name: text("name").notNull(),
    description: text("description"),
    unitCostCents: integer("unit_cost_cents"),
    ebayPriceCents: integer("ebay_price_cents"),
    createdBy: text("created_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("chk_inventory_unit_cost_non_negative", sql`${table.unitCostCents} IS NULL OR ${table.unitCostCents} >= 0`),
    check("chk_inventory_ebay_price_non_negative", sql`${table.ebayPriceCents} IS NULL OR ${table.ebayPriceCents} >= 0`),
    index("idx_inventory_products_name").on(table.name),
    index("idx_inventory_products_created").on(table.createdAt),
  ]
);

/**
 * Per-account eBay listings for a catalog product. One listing per product and
 * eBay account; the account-specific price lives here rather than on the
 * product, which only keeps a legacy price fallback.
 */
export const inventoryListings = pgTable(
  "inventory_listings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    inventoryProductId: uuid("inventory_product_id")
      .notNull()
      .references(() => inventoryProducts.id, { onDelete: "cascade" }),
    ebayAccountId: uuid("ebay_account_id")
      .notNull()
      .references(() => ebayAccounts.id),
    ebayItemId: text("ebay_item_id"),
    listedPriceCents: integer("listed_price_cents"),
    isActive: boolean("is_active").default(true).notNull(),
    itemIdMarkingPending: boolean("item_id_marking_pending").default(false).notNull(),
    itemIdMarkedAt: timestamp("item_id_marked_at", { withTimezone: true }),
    itemIdMarkedBy: text("item_id_marked_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: text("created_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("uq_inventory_listing_product_account").on(
      table.inventoryProductId,
      table.ebayAccountId
    ),
    index("idx_listing_product").on(table.inventoryProductId),
    index("idx_listing_account").on(table.ebayAccountId),
    index("idx_listing_ebay_item").on(table.ebayItemId),
    index("idx_listing_item_marking_pending").on(table.itemIdMarkingPending),
    check(
      "chk_inventory_listing_price_non_negative",
      sql`${table.listedPriceCents} IS NULL OR ${table.listedPriceCents} >= 0`
    ),
  ]
);

/**
 * Authoritative Append-Only Immutable Inventory Movements Ledger
 */
export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    movementNumber: text("movement_number").notNull().unique(), // e.g. MOV-2026-00000001
    idempotencyKey: text("idempotency_key").notNull().unique(), // Universal duplicate movement guard
    movementType: movementTypeEnum("movement_type").notNull(),
    sku: text("sku").notNull(),
    quantity: integer("quantity").notNull(),
    sourceLocationId: uuid("source_location_id").references(() => warehouseLocations.id),
    sourceState: inventoryStateEnum("source_state"),
    destinationLocationId: uuid("destination_location_id").references(() => warehouseLocations.id),
    destinationState: inventoryStateEnum("destination_state"),
    sourceReferenceType: movementReferenceTypeEnum("source_reference_type").notNull(),
    sourceReferenceId: text("source_reference_id").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    approvalReference: text("approval_reference"),
    reason: text("reason").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_mov_sku").on(table.sku),
    index("idx_mov_source_ref").on(table.sourceReferenceType, table.sourceReferenceId),
    index("idx_mov_actor").on(table.actorId),
    index("idx_mov_idempotency").on(table.idempotencyKey),
    index("idx_mov_created_at").on(table.createdAt),
    index("idx_mov_type").on(table.movementType),
    check("chk_mov_qty_gt_zero", sql`${table.quantity} > 0`),
  ]
);

/**
 * Serialized Unit Tracking (Unique product unit lifecycle)
 */
export const serializedUnits = pgTable(
  "serialized_units",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rmaLineItemId: uuid("rma_line_item_id").references(() => rmaLineItems.id),
    sku: text("sku").notNull(),
    serialNumber: text("serial_number"),
    conditionGrade: cosmeticGradeEnum("condition_grade").default("UNTESTED").notNull(),
    functionalStatus: functionalStatusEnum("functional_status").default("UNTESTED").notNull(),
    currentLocationId: uuid("current_location_id")
      .notNull()
      .references(() => warehouseLocations.id),
    currentState: inventoryStateEnum("current_state").default("QUARANTINE").notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_ser_sku").on(table.sku),
    index("idx_ser_serial").on(table.serialNumber),
    index("idx_ser_loc_state").on(table.currentLocationId, table.currentState),
    index("idx_ser_rma_line").on(table.rmaLineItemId),
  ]
);

/**
 * Archived product metadata removed from active workflows. These tables retain
 * historical records without exposing mobile-specific fields to the application.
 */
export const legacyRmaLineItemMetadata = pgTable("legacy_rma_line_item_metadata", {
  rmaLineItemId: uuid("rma_line_item_id").primaryKey(),
  category: text("category"),
  deviceModel: text("device_model"),
  modelNumber: text("model_number"),
  variant: text("variant"),
  archivedAt: timestamp("archived_at", { withTimezone: true }).defaultNow().notNull(),
});

export const legacyInspectionMetadata = pgTable("legacy_inspection_metadata", {
  inspectionSessionId: uuid("inspection_session_id").primaryKey(),
  category: text("category"),
  modelVerified: boolean("model_verified"),
  serialImeiVerified: boolean("serial_imei_verified"),
  missingAccessories: jsonb("missing_accessories").$type<string[]>(),
  visibleDamage: jsonb("visible_damage").$type<string[]>(),
  checklistDetails: jsonb("checklist_details").$type<Record<string, unknown>>(),
  archivedAt: timestamp("archived_at", { withTimezone: true }).defaultNow().notNull(),
});

export const legacySerializedUnitImeis = pgTable("legacy_serialized_unit_imeis", {
  serializedUnitId: uuid("serialized_unit_id").primaryKey(),
  imei1: text("imei_1"),
  imei2: text("imei_2"),
  archivedAt: timestamp("archived_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Junction Table Linking Inventory Movements to Serialized Units
 */
export const inventoryMovementSerializedItems = pgTable(
  "inventory_movement_serialized_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    inventoryMovementId: uuid("inventory_movement_id")
      .notNull()
      .references(() => inventoryMovements.id, { onDelete: "cascade" }),
    serializedUnitId: uuid("serialized_unit_id")
      .notNull()
      .references(() => serializedUnits.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("uq_mov_serialized_unit").on(table.inventoryMovementId, table.serializedUnitId),
    index("idx_mov_ser_unit").on(table.serializedUnitId),
  ]
);

/**
 * Alias export for backward compatibility
 */
export const serializedUnitMovements = inventoryMovementSerializedItems;

/**
 * Outbound Warehouse Shipment Orders
 */
export const outboundShipments = pgTable(
  "outbound_shipments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shipmentNumber: text("shipment_number").notNull().unique(), // e.g. SHP-2026-000001
    ebayAccountId: uuid("ebay_account_id").references(() => ebayAccounts.id),
    purpose: shipmentPurposeEnum("purpose").default("ORDER").notNull(),
    vendorId: uuid("vendor_id").references(() => externalVendors.id),
    rmaId: uuid("rma_id").references(() => rmaRecords.id),
    dispositionApprovalId: uuid("disposition_approval_id").references(() => dispositionApprovals.id),
    externalOrderId: text("external_order_id"),
    customerName: text("customer_name").notNull(),
    shippingAddress: jsonb("shipping_address").notNull(),
    carrier: carrierEnum("carrier"),
    trackingNumber: text("tracking_number"),
    trackingStatus: text("tracking_status"),
    trackingStatusDetail: text("tracking_status_detail"),
    trackingEventAt: timestamp("tracking_event_at", { withTimezone: true }),
    trackingUpdatedAt: timestamp("tracking_updated_at", { withTimezone: true }),
    trackingRegisteredAt: timestamp("tracking_registered_at", { withTimezone: true }),
    trackingRegistrationError: text("tracking_registration_error"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    status: shipmentStatusEnum("status").default("DRAFT").notNull(),
    packageCount: integer("package_count").default(1).notNull(),
    packageWeight: text("package_weight"),
    packageWeightUnit: text("package_weight_unit").default("lbs"),
    dimensions: jsonb("dimensions").$type<{
      length: number;
      width: number;
      height: number;
      unit: "in" | "cm";
    }>(),
    shippingLabelAttachmentId: uuid("shipping_label_attachment_id"),
    labelRequestedAt: timestamp("label_requested_at", { withTimezone: true }),
    labelUploadedBy: text("label_uploaded_by").references(() => users.id),
    labelUploadedAt: timestamp("label_uploaded_at", { withTimezone: true }),
    notes: text("notes"),
    idempotencyKey: text("idempotency_key").unique(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    dispatchedBy: text("dispatched_by").references(() => users.id),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_shp_number").on(table.shipmentNumber),
    index("idx_shp_status").on(table.status),
    index("idx_shp_tracking").on(table.trackingNumber),
    index("idx_shp_order_id").on(table.externalOrderId),
    index("idx_shp_account_id").on(table.ebayAccountId),
    index("idx_shp_created_at").on(table.createdAt),
    check("chk_shp_pkg_gt_zero", sql`${table.packageCount} > 0`),
    check("chk_shp_number_format", sql`${table.shipmentNumber} ~ '^SHIP-[0-9]{4}-[0-9]{6,}$'`),
  ]
);

/**
 * Persisted Carrier Tracking Events for Outbound Shipments
 */
export const shipmentTrackingEvents = pgTable(
  "shipment_tracking_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => outboundShipments.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("INTERNAL"),
    providerEventKey: text("provider_event_key").notNull().unique(),
    carrier: text("carrier"),
    status: text("status").notNull(),
    subStatus: text("sub_status"),
    description: text("description"),
    location: text("location"),
    eventAt: timestamp("event_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
    rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    index("idx_shp_tracking_event_shipment").on(table.shipmentId, table.eventAt),
    index("idx_shp_tracking_event_received").on(table.receivedAt),
  ]
);

/**
 * Requested Line Items for Outbound Shipments
 */
export const outboundShipmentItems = pgTable(
  "outbound_shipment_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => outboundShipments.id, { onDelete: "cascade" }),
    sourceDispositionItemId: uuid("source_disposition_item_id").references(() => dispositionItems.id),
    sku: text("sku").notNull(),
    requestedQuantity: integer("requested_quantity").notNull(),
    pickedQuantity: integer("picked_quantity").default(0).notNull(),
    packedQuantity: integer("packed_quantity").default(0).notNull(),
    isSerialized: boolean("is_serialized").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_shp_item_shipment").on(table.shipmentId),
    index("idx_shp_item_sku").on(table.sku),
    check("chk_shp_req_qty_gt_zero", sql`${table.requestedQuantity} > 0`),
    check("chk_shp_pick_lte_req", sql`${table.pickedQuantity} <= ${table.requestedQuantity}`),
    check("chk_shp_pack_lte_pick", sql`${table.packedQuantity} <= ${table.pickedQuantity}`),
  ]
);

/**
 * Item-by-Item Confirmations for Outbound Picks
 */
export const shipmentPicks = pgTable(
  "shipment_picks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shipmentItemId: uuid("shipment_item_id")
      .notNull()
      .references(() => outboundShipmentItems.id, { onDelete: "cascade" }),
    serializedUnitId: uuid("serialized_unit_id").references(() => serializedUnits.id),
    locationId: uuid("location_id")
      .notNull()
      .references(() => warehouseLocations.id),
    quantityPicked: integer("quantity_picked").notNull(),
    pickedBy: text("picked_by")
      .notNull()
      .references(() => users.id),
    barcodeScanned: text("barcode_scanned").notNull(),
    pickedAt: timestamp("picked_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_pick_item_id").on(table.shipmentItemId),
    index("idx_pick_ser_unit").on(table.serializedUnitId),
    index("idx_pick_location").on(table.locationId),
    index("idx_pick_actor").on(table.pickedBy),
    check("chk_pick_qty_gt_zero", sql`${table.quantityPicked} > 0`),
  ]
);

/**
 * File & Photo Object Storage Attachments Metadata (Private S3)
 */
export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityType: text("entity_type").notNull(), // 'RMA_RECORD' | 'RECEIVING_SESSION' | 'INSPECTION_SESSION' | 'SHIPMENT_ORDER'
    entityId: uuid("entity_id").notNull(),
    fileName: text("file_name").notNull(),
    fileKey: text("file_key").notNull(), // Object S3 key
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    category: attachmentCategoryEnum("category").notNull(),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_att_entity").on(table.entityType, table.entityId),
    index("idx_att_uploader").on(table.uploadedBy),
    index("idx_att_created_at").on(table.createdAt),
  ]
);

/**
 * In-App Operational Notifications Table
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    role: text("role"),
    category: text("category").notNull().default("GENERAL"),
    type: text("type").notNull(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    linkUrl: text("link_url"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_notif_user_id").on(table.userId),
    index("idx_notif_role").on(table.role),
    index("idx_notif_read_at").on(table.readAt),
    index("idx_notif_created_at").on(table.createdAt),
  ]
);

export type NotificationRecord = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;

/** Per-user read marks, so a role-wide notification is read independently by each recipient. */
export const notificationReads = pgTable(
  "notification_reads",
  {
    notificationId: uuid("notification_id")
      .notNull()
      .references(() => notifications.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("uq_notification_read_user").on(table.notificationId, table.userId),
    index("idx_notif_read_user").on(table.userId, table.readAt),
  ]
);

export const notificationPreferences = pgTable("notification_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  intake: boolean("intake").notNull().default(true),
  discrepancy: boolean("discrepancy").notNull().default(true),
  approvals: boolean("approvals").notNull().default(true),
  shipping: boolean("shipping").notNull().default(true),
  security: boolean("security").notNull().default(true),
  inAppEnabled: boolean("in_app_enabled").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type NotificationPreferencesRecord = typeof notificationPreferences.$inferSelect;

/** Application integration credentials, encrypted before they reach the database. */
export const integrationSettings = pgTable("integration_settings", {
  settingKey: text("setting_key").primaryKey(),
  encryptedValue: text("encrypted_value").notNull(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Read-only credentials for external reporting clients. Only token hashes are stored. */
export const reportAccessKeys = pgTable(
  "report_access_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    tokenHint: text("token_hint").notNull(),
    ownerSessionVersion: integer("owner_session_version").notNull(),
    reportIds: text("report_ids").array().notNull(),
    allowAnalytics: boolean("allow_analytics").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [index("idx_report_access_keys_user_id").on(table.userId)]
);

/**
 * Supplier Returns & Refunds Tracking Table
 */
export const supplierRefunds = pgTable(
  "supplier_refunds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    rmaId: uuid("rma_id").references(() => rmaRecords.id, { onDelete: "cascade" }),
    dispositionItemId: uuid("disposition_item_id").references(() => dispositionItems.id, { onDelete: "set null" }),
    ebayAccountId: uuid("ebay_account_id").references(() => ebayAccounts.id),
    orderId: text("order_id").notNull(),
    vendorId: uuid("vendor_id").references(() => externalVendors.id, { onDelete: "set null" }),
    vendorName: text("vendor_name").notNull(),
    vendorRmaNumber: text("vendor_rma_number"),
    carrier: carrierEnum("carrier"),
    trackingNumber: text("tracking_number"),
    status: supplierRefundStatusEnum("status").default("PENDING").notNull(),
    expectedRefundCents: integer("expected_refund_cents").default(0).notNull(),
    actualRefundCents: integer("actual_refund_cents"),
    deductionCents: integer("deduction_cents").default(0).notNull(),
    deductionReason: text("deduction_reason"),
    refundReference: text("refund_reference"),
    itemTitle: text("item_title"),
    sku: text("sku"),
    quantity: integer("quantity").default(1).notNull(),
    notes: text("notes"),
    sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
    decisionAt: timestamp("decision_at", { withTimezone: true }),
    refundReceivedAt: timestamp("refund_received_at", { withTimezone: true }),
    createdBy: text("created_by").references(() => users.id),
    updatedBy: text("updated_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_supplier_refunds_order_id").on(table.orderId),
    index("idx_supplier_refunds_rma_id").on(table.rmaId),
    index("idx_supplier_refunds_status").on(table.status),
    index("idx_supplier_refunds_vendor_id").on(table.vendorId),
    index("idx_supplier_refunds_created_at").on(table.createdAt),
  ]
);

export type SupplierRefundRecord = typeof supplierRefunds.$inferSelect;
export type NewSupplierRefundRecord = typeof supplierRefunds.$inferInsert;

/**
 * Incoming Stock Bulk Shipments (Supplier/eBay Staff Purchase Orders Checked Into Inventory)
 */
export const inboundStockShipments = pgTable(
  "inbound_stock_shipments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shipmentNumber: text("shipment_number").notNull().unique(),
    supplierName: text("supplier_name").notNull(),
    referenceNumber: text("reference_number"),
    carrier: carrierEnum("carrier"),
    trackingNumber: text("tracking_number"),
    expectedDate: timestamp("expected_date", { withTimezone: true }),
    status: inboundStockShipmentStatusEnum("status").default("PENDING").notNull(),
    notes: text("notes"),
    receivingNotes: text("receiving_notes"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    receivedBy: text("received_by").references(() => users.id),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_inbound_stock_number").on(table.shipmentNumber),
    index("idx_inbound_stock_status").on(table.status),
    index("idx_inbound_stock_tracking").on(table.trackingNumber),
    index("idx_inbound_stock_created_at").on(table.createdAt),
    check("chk_inbound_stock_number_format", sql`${table.shipmentNumber} ~ '^STK-[0-9]{4}-[0-9]{6,}$'`),
  ]
);

export type InboundStockShipmentRecord = typeof inboundStockShipments.$inferSelect;

export const inboundStockShipmentItems = pgTable(
  "inbound_stock_shipment_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => inboundStockShipments.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => inventoryProducts.id, { onDelete: "set null" }),
    sku: text("sku").notNull(),
    title: text("title").notNull(),
    expectedQuantity: integer("expected_quantity").notNull(),
    receivedQuantity: integer("received_quantity").default(0).notNull(),
    unitCostCents: integer("unit_cost_cents"),
    discrepancyNotes: text("discrepancy_notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_inbound_stock_items_shipment").on(table.shipmentId),
    index("idx_inbound_stock_items_sku").on(table.sku),
    check("chk_inbound_stock_expected_gt_zero", sql`${table.expectedQuantity} > 0`),
    check("chk_inbound_stock_received_gte_zero", sql`${table.receivedQuantity} >= 0`),
  ]
);

export type InboundStockShipmentItemRecord = typeof inboundStockShipmentItems.$inferSelect;
