CREATE TYPE "public"."attachment_category_enum" AS ENUM('RETURN_LABEL', 'CARRIER_LABEL', 'RECEIVING_PHOTO', 'DEFECT_PHOTO', 'PACKING_PHOTO', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."carrier_enum" AS ENUM('USPS', 'UPS', 'FEDEX', 'DHL', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."cosmetic_grade_enum" AS ENUM('GRADE_A', 'GRADE_B', 'GRADE_C', 'DEFECTIVE', 'UNTESTED');--> statement-breakpoint
CREATE TYPE "public"."discrepancy_type_enum" AS ENUM('NONE', 'SHORT', 'OVER', 'WRONG_ITEM', 'DAMAGED_IN_TRANSIT');--> statement-breakpoint
CREATE TYPE "public"."disposition_approval_status_enum" AS ENUM('PENDING', 'APPROVED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."disposition_channel_enum" AS ENUM('RESTOCK', 'RELIST', 'RETURN_TO_VENDOR', 'REPAIR', 'SCRAP', 'HOLD');--> statement-breakpoint
CREATE TYPE "public"."functional_status_enum" AS ENUM('PASS', 'FAIL', 'PARTIAL_FAIL', 'UNTESTED');--> statement-breakpoint
CREATE TYPE "public"."hardware_category_enum" AS ENUM('LCD_ASSEMBLY', 'BATTERY', 'CHARGING_PORT', 'CAMERA', 'SPEAKER', 'FLEX_CABLE', 'BACK_GLASS', 'SMALL_PARTS', 'COMPLETE_DEVICE');--> statement-breakpoint
CREATE TYPE "public"."inventory_state_enum" AS ENUM('AVAILABLE', 'QUARANTINE', 'RESERVED_FOR_LISTING', 'RESERVED_FOR_SHIPMENT', 'REPAIR_HOLD', 'VENDOR_RETURN_PENDING', 'SCRAP_PENDING', 'SCRAPPED', 'SHIPPED');--> statement-breakpoint
CREATE TYPE "public"."location_type_enum" AS ENUM('RECEIVING', 'INSPECTION', 'AVAILABLE_STOCK', 'REPAIR', 'VENDOR_RETURNS', 'SCRAP', 'HOLD', 'SHIPPING_DISPATCH');--> statement-breakpoint
CREATE TYPE "public"."movement_reference_type_enum" AS ENUM('RMA_RECEIVING', 'DISPOSITION', 'SHIPMENT', 'CYCLE_COUNT_ADJUSTMENT', 'VENDOR_RETURN');--> statement-breakpoint
CREATE TYPE "public"."movement_type_enum" AS ENUM('RECEIVING_INTO_QUARANTINE', 'QUARANTINE_TO_INSPECTION', 'RESTOCK_AVAILABLE', 'RELIST_RESERVED', 'RTV_TRANSFER', 'REPAIR_TRANSFER', 'SCRAP_TRANSFER', 'HOLD_TRANSFER', 'SHIPMENT_RESERVATION', 'SHIPMENT_PICK', 'SHIPMENT_DISPATCH', 'SHIPMENT_CANCEL_RELEASE', 'CYCLE_COUNT_ADJUSTMENT');--> statement-breakpoint
CREATE TYPE "public"."package_condition_enum" AS ENUM('INTACT', 'DAMAGED', 'TORN', 'OPENED_TAPED', 'WATER_DAMAGE', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."rma_priority_enum" AS ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT');--> statement-breakpoint
CREATE TYPE "public"."rma_status_enum" AS ENUM('DRAFT', 'ACCEPTED', 'AWAITING_SHIPMENT', 'IN_TRANSIT', 'DELIVERED_AWAITING_PHYSICAL_RECEIPT', 'RECEIVED', 'INSPECTION_IN_PROGRESS', 'AWAITING_DISPOSITION_APPROVAL', 'APPROVED_FOR_PROCESSING', 'PROCESSING', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."shipment_status_enum" AS ENUM('DRAFT', 'PENDING', 'PICKING', 'PACKED', 'DISPATCHED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."warehouse_zone_enum" AS ENUM('RECEIVING', 'INSPECTION', 'AVAILABLE_STOCK', 'REPAIR', 'VENDOR_RETURNS', 'SCRAP', 'HOLD', 'SHIPPING');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"file_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"file_size_bytes" integer NOT NULL,
	"category" "attachment_category_enum" NOT NULL,
	"uploaded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"actor_email" text NOT NULL,
	"actor_role" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"old_values" jsonb,
	"new_values" jsonb,
	"diff" jsonb,
	"metadata" jsonb,
	"request_ip" text NOT NULL,
	"user_agent" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "disposition_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rma_id" uuid NOT NULL,
	"requested_by" text NOT NULL,
	"approved_by" text,
	"status" "disposition_approval_status_enum" DEFAULT 'PENDING' NOT NULL,
	"rejection_reason" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "disposition_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"disposition_approval_id" uuid NOT NULL,
	"rma_line_item_id" uuid NOT NULL,
	"serialized_unit_id" uuid,
	"disposition_channel" "disposition_channel_enum" NOT NULL,
	"quantity" integer NOT NULL,
	"target_inventory_state" "inventory_state_enum" NOT NULL,
	"target_location_id" uuid NOT NULL,
	"condition_grade" "cosmetic_grade_enum",
	"relist_ebay_account_id" uuid,
	"relist_new_item_id" text,
	"vendor_id" uuid,
	"vendor_rma_number" text,
	"vendor_tracking_number" text,
	"repair_work_order_id" text,
	"repair_technician_id" text,
	"scrap_authorized_by" text,
	"scrap_reason" text,
	"hold_reason" text,
	"is_executed" boolean DEFAULT false NOT NULL,
	"executed_by" text,
	"executed_at" timestamp with time zone,
	"inventory_movement_id" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_disp_item_qty_gt_zero" CHECK ("disposition_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "ebay_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_name" text NOT NULL,
	"account_code" text NOT NULL,
	"seller_username" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ebay_accounts_account_name_unique" UNIQUE("account_name"),
	CONSTRAINT "ebay_accounts_account_code_unique" UNIQUE("account_code")
);
--> statement-breakpoint
CREATE TABLE "external_vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_name" text NOT NULL,
	"vendor_code" text NOT NULL,
	"contact_person" text NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text NOT NULL,
	"address" text NOT NULL,
	"rma_policy_notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_vendors_vendor_code_unique" UNIQUE("vendor_code")
);
--> statement-breakpoint
CREATE TABLE "inspection_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rma_line_item_id" uuid NOT NULL,
	"inspector_id" text NOT NULL,
	"category" "hardware_category_enum" NOT NULL,
	"sku_verified" boolean DEFAULT false NOT NULL,
	"model_verified" boolean DEFAULT false NOT NULL,
	"serial_imei_verified" boolean DEFAULT false NOT NULL,
	"appearance_grade" "cosmetic_grade_enum" NOT NULL,
	"functional_status" "functional_status_enum" NOT NULL,
	"functional_test_passed" boolean DEFAULT false NOT NULL,
	"missing_accessories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"visible_damage" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checklist_details" jsonb NOT NULL,
	"recommended_disposition" "disposition_channel_enum" NOT NULL,
	"inspector_notes" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sku" text NOT NULL,
	"location_id" uuid NOT NULL,
	"state" "inventory_state_enum" NOT NULL,
	"quantity_on_hand" integer DEFAULT 0 NOT NULL,
	"quantity_allocated" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_sku_location_state" UNIQUE("sku","location_id","state"),
	CONSTRAINT "chk_balance_on_hand_gte_zero" CHECK ("inventory_balances"."quantity_on_hand" >= 0),
	CONSTRAINT "chk_balance_allocated_gte_zero" CHECK ("inventory_balances"."quantity_allocated" >= 0),
	CONSTRAINT "chk_balance_allocated_lte_on_hand" CHECK ("inventory_balances"."quantity_allocated" <= "inventory_balances"."quantity_on_hand")
);
--> statement-breakpoint
CREATE TABLE "inventory_movement_serialized_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inventory_movement_id" uuid NOT NULL,
	"serialized_unit_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_mov_serialized_unit" UNIQUE("inventory_movement_id","serialized_unit_id")
);
--> statement-breakpoint
CREATE TABLE "inventory_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"movement_number" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"movement_type" "movement_type_enum" NOT NULL,
	"sku" text NOT NULL,
	"quantity" integer NOT NULL,
	"source_location_id" uuid,
	"source_state" "inventory_state_enum",
	"destination_location_id" uuid,
	"destination_state" "inventory_state_enum",
	"source_reference_type" "movement_reference_type_enum" NOT NULL,
	"source_reference_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"approval_reference" text,
	"reason" text NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_movements_movement_number_unique" UNIQUE("movement_number"),
	CONSTRAINT "inventory_movements_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "chk_mov_qty_gt_zero" CHECK ("inventory_movements"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "outbound_shipment_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shipment_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"requested_quantity" integer NOT NULL,
	"picked_quantity" integer DEFAULT 0 NOT NULL,
	"packed_quantity" integer DEFAULT 0 NOT NULL,
	"is_serialized" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_shp_req_qty_gt_zero" CHECK ("outbound_shipment_items"."requested_quantity" > 0),
	CONSTRAINT "chk_shp_pick_lte_req" CHECK ("outbound_shipment_items"."picked_quantity" <= "outbound_shipment_items"."requested_quantity"),
	CONSTRAINT "chk_shp_pack_lte_pick" CHECK ("outbound_shipment_items"."packed_quantity" <= "outbound_shipment_items"."picked_quantity")
);
--> statement-breakpoint
CREATE TABLE "outbound_shipments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shipment_number" text NOT NULL,
	"ebay_account_id" uuid,
	"external_order_id" text,
	"customer_name" text NOT NULL,
	"shipping_address" jsonb NOT NULL,
	"carrier" "carrier_enum",
	"tracking_number" text,
	"status" "shipment_status_enum" DEFAULT 'DRAFT' NOT NULL,
	"package_count" integer DEFAULT 1 NOT NULL,
	"shipping_label_attachment_id" uuid,
	"notes" text,
	"idempotency_key" text,
	"created_by" text NOT NULL,
	"dispatched_by" text,
	"dispatched_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancellation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbound_shipments_shipment_number_unique" UNIQUE("shipment_number"),
	CONSTRAINT "outbound_shipments_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "chk_shp_pkg_gt_zero" CHECK ("outbound_shipments"."package_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "physical_receiving_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receiving_session_id" uuid NOT NULL,
	"rma_line_item_id" uuid NOT NULL,
	"quantity_expected" integer NOT NULL,
	"quantity_received" integer NOT NULL,
	"quantity_discrepancy" integer DEFAULT 0 NOT NULL,
	"discrepancy_type" "discrepancy_type_enum" DEFAULT 'NONE' NOT NULL,
	"discrepancy_reason" text,
	"condition_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_rcv_item_qty_gte_zero" CHECK ("physical_receiving_items"."quantity_received" >= 0)
);
--> statement-breakpoint
CREATE TABLE "physical_receiving_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rma_id" uuid NOT NULL,
	"received_by" text NOT NULL,
	"package_count" integer NOT NULL,
	"package_condition" "package_condition_enum" NOT NULL,
	"carrier" "carrier_enum",
	"delivery_tracking_number" text,
	"receiving_location_id" uuid NOT NULL,
	"receiving_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_rcv_pkg_count_gt_zero" CHECK ("physical_receiving_sessions"."package_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "rma_line_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rma_id" uuid NOT NULL,
	"line_number" integer NOT NULL,
	"sku" text NOT NULL,
	"item_id" text,
	"title" text NOT NULL,
	"category" "hardware_category_enum" NOT NULL,
	"device_model" text NOT NULL,
	"model_number" text,
	"variant" text,
	"is_serialized" boolean DEFAULT false NOT NULL,
	"expected_quantity" integer NOT NULL,
	"received_quantity" integer DEFAULT 0 NOT NULL,
	"restocked_quantity" integer DEFAULT 0 NOT NULL,
	"relisted_quantity" integer DEFAULT 0 NOT NULL,
	"returned_quantity" integer DEFAULT 0 NOT NULL,
	"repaired_quantity" integer DEFAULT 0 NOT NULL,
	"scrapped_quantity" integer DEFAULT 0 NOT NULL,
	"hold_quantity" integer DEFAULT 0 NOT NULL,
	"line_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_rma_line_number" UNIQUE("rma_id","line_number"),
	CONSTRAINT "chk_line_expected_gt_zero" CHECK ("rma_line_items"."expected_quantity" > 0),
	CONSTRAINT "chk_line_received_gte_zero" CHECK ("rma_line_items"."received_quantity" >= 0),
	CONSTRAINT "chk_line_restocked_gte_zero" CHECK ("rma_line_items"."restocked_quantity" >= 0),
	CONSTRAINT "chk_line_relisted_gte_zero" CHECK ("rma_line_items"."relisted_quantity" >= 0),
	CONSTRAINT "chk_line_returned_gte_zero" CHECK ("rma_line_items"."returned_quantity" >= 0),
	CONSTRAINT "chk_line_repaired_gte_zero" CHECK ("rma_line_items"."repaired_quantity" >= 0),
	CONSTRAINT "chk_line_scrapped_gte_zero" CHECK ("rma_line_items"."scrapped_quantity" >= 0),
	CONSTRAINT "chk_line_hold_gte_zero" CHECK ("rma_line_items"."hold_quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "rma_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rma_number" text NOT NULL,
	"sequence_year" integer,
	"sequence_number" integer,
	"ebay_account_id" uuid NOT NULL,
	"return_request_id" text NOT NULL,
	"order_id" text NOT NULL,
	"buyer_username" text NOT NULL,
	"buyer_name" text,
	"buyer_email" text,
	"carrier" "carrier_enum",
	"tracking_number" text,
	"status" "rma_status_enum" DEFAULT 'DRAFT' NOT NULL,
	"priority" "rma_priority_enum" DEFAULT 'NORMAL' NOT NULL,
	"reason_category" text NOT NULL,
	"buyer_comments" text,
	"internal_notes" text,
	"duplicate_warning_flag" boolean DEFAULT false NOT NULL,
	"duplicate_resolution_notes" text,
	"label_attachment_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rma_records_rma_number_unique" UNIQUE("rma_number"),
	CONSTRAINT "uq_account_return_request" UNIQUE("ebay_account_id","return_request_id"),
	CONSTRAINT "chk_rma_number_format" CHECK ("rma_records"."rma_number" ~ '^RMA-[0-9]{4}-[0-9]{6,}$')
);
--> statement-breakpoint
CREATE TABLE "rma_sequences" (
	"year" integer PRIMARY KEY NOT NULL,
	"last_sequence" integer DEFAULT 0 NOT NULL,
	"last_number" integer GENERATED ALWAYS AS ("last_sequence") STORED,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_rma_sequences_year_range" CHECK ("rma_sequences"."year" >= 2000 AND "rma_sequences"."year" <= 2100),
	CONSTRAINT "chk_rma_sequences_non_negative" CHECK ("rma_sequences"."last_sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "rma_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rma_id" uuid NOT NULL,
	"old_status" "rma_status_enum",
	"new_status" "rma_status_enum" NOT NULL,
	"actor_id" text NOT NULL,
	"reason" text NOT NULL,
	"notes" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "serialized_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rma_line_item_id" uuid,
	"sku" text NOT NULL,
	"serial_number" text,
	"imei_1" text,
	"imei_2" text,
	"condition_grade" "cosmetic_grade_enum" DEFAULT 'UNTESTED' NOT NULL,
	"functional_status" "functional_status_enum" DEFAULT 'UNTESTED' NOT NULL,
	"current_location_id" uuid NOT NULL,
	"current_state" "inventory_state_enum" DEFAULT 'QUARANTINE' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "shipment_picks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shipment_item_id" uuid NOT NULL,
	"serialized_unit_id" uuid,
	"location_id" uuid NOT NULL,
	"quantity_picked" integer NOT NULL,
	"picked_by" text NOT NULL,
	"barcode_scanned" text NOT NULL,
	"picked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pick_qty_gt_zero" CHECK ("shipment_picks"."quantity_picked" > 0)
);
--> statement-breakpoint
CREATE TABLE "two_factors" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" boolean DEFAULT true NOT NULL,
	"failed_verification_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "two_factors_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "user_ebay_account_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"ebay_account_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"assigned_by" text NOT NULL,
	CONSTRAINT "uq_user_ebay_assignment" UNIQUE("user_id","ebay_account_id")
);
--> statement-breakpoint
CREATE TABLE "user_warehouse_location_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"warehouse_location_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"assigned_by" text NOT NULL,
	CONSTRAINT "uq_user_warehouse_location" UNIQUE("user_id","warehouse_location_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"role" text DEFAULT 'VIEWER_AUDITOR' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"session_version" integer DEFAULT 1 NOT NULL,
	"two_factor_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "warehouse_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"zone" text NOT NULL,
	"location_type" text NOT NULL,
	"barcode" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warehouse_locations_code_unique" UNIQUE("code"),
	CONSTRAINT "warehouse_locations_barcode_unique" UNIQUE("barcode")
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_approvals" ADD CONSTRAINT "disposition_approvals_rma_id_rma_records_id_fk" FOREIGN KEY ("rma_id") REFERENCES "public"."rma_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_approvals" ADD CONSTRAINT "disposition_approvals_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_approvals" ADD CONSTRAINT "disposition_approvals_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_items" ADD CONSTRAINT "disposition_items_disposition_approval_id_disposition_approvals_id_fk" FOREIGN KEY ("disposition_approval_id") REFERENCES "public"."disposition_approvals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_items" ADD CONSTRAINT "disposition_items_rma_line_item_id_rma_line_items_id_fk" FOREIGN KEY ("rma_line_item_id") REFERENCES "public"."rma_line_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_items" ADD CONSTRAINT "disposition_items_serialized_unit_id_serialized_units_id_fk" FOREIGN KEY ("serialized_unit_id") REFERENCES "public"."serialized_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_items" ADD CONSTRAINT "disposition_items_target_location_id_warehouse_locations_id_fk" FOREIGN KEY ("target_location_id") REFERENCES "public"."warehouse_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_items" ADD CONSTRAINT "disposition_items_relist_ebay_account_id_ebay_accounts_id_fk" FOREIGN KEY ("relist_ebay_account_id") REFERENCES "public"."ebay_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_items" ADD CONSTRAINT "disposition_items_vendor_id_external_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."external_vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_items" ADD CONSTRAINT "disposition_items_scrap_authorized_by_users_id_fk" FOREIGN KEY ("scrap_authorized_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disposition_items" ADD CONSTRAINT "disposition_items_executed_by_users_id_fk" FOREIGN KEY ("executed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_sessions" ADD CONSTRAINT "inspection_sessions_rma_line_item_id_rma_line_items_id_fk" FOREIGN KEY ("rma_line_item_id") REFERENCES "public"."rma_line_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_sessions" ADD CONSTRAINT "inspection_sessions_inspector_id_users_id_fk" FOREIGN KEY ("inspector_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_location_id_warehouse_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."warehouse_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movement_serialized_items" ADD CONSTRAINT "inventory_movement_serialized_items_inventory_movement_id_inventory_movements_id_fk" FOREIGN KEY ("inventory_movement_id") REFERENCES "public"."inventory_movements"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movement_serialized_items" ADD CONSTRAINT "inventory_movement_serialized_items_serialized_unit_id_serialized_units_id_fk" FOREIGN KEY ("serialized_unit_id") REFERENCES "public"."serialized_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_source_location_id_warehouse_locations_id_fk" FOREIGN KEY ("source_location_id") REFERENCES "public"."warehouse_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_destination_location_id_warehouse_locations_id_fk" FOREIGN KEY ("destination_location_id") REFERENCES "public"."warehouse_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_shipment_items" ADD CONSTRAINT "outbound_shipment_items_shipment_id_outbound_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."outbound_shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD CONSTRAINT "outbound_shipments_ebay_account_id_ebay_accounts_id_fk" FOREIGN KEY ("ebay_account_id") REFERENCES "public"."ebay_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD CONSTRAINT "outbound_shipments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_shipments" ADD CONSTRAINT "outbound_shipments_dispatched_by_users_id_fk" FOREIGN KEY ("dispatched_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_receiving_items" ADD CONSTRAINT "physical_receiving_items_receiving_session_id_physical_receiving_sessions_id_fk" FOREIGN KEY ("receiving_session_id") REFERENCES "public"."physical_receiving_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_receiving_items" ADD CONSTRAINT "physical_receiving_items_rma_line_item_id_rma_line_items_id_fk" FOREIGN KEY ("rma_line_item_id") REFERENCES "public"."rma_line_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_receiving_sessions" ADD CONSTRAINT "physical_receiving_sessions_rma_id_rma_records_id_fk" FOREIGN KEY ("rma_id") REFERENCES "public"."rma_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_receiving_sessions" ADD CONSTRAINT "physical_receiving_sessions_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_receiving_sessions" ADD CONSTRAINT "physical_receiving_sessions_receiving_location_id_warehouse_locations_id_fk" FOREIGN KEY ("receiving_location_id") REFERENCES "public"."warehouse_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_line_items" ADD CONSTRAINT "rma_line_items_rma_id_rma_records_id_fk" FOREIGN KEY ("rma_id") REFERENCES "public"."rma_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_records" ADD CONSTRAINT "rma_records_sequence_year_rma_sequences_year_fk" FOREIGN KEY ("sequence_year") REFERENCES "public"."rma_sequences"("year") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_records" ADD CONSTRAINT "rma_records_ebay_account_id_ebay_accounts_id_fk" FOREIGN KEY ("ebay_account_id") REFERENCES "public"."ebay_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_records" ADD CONSTRAINT "rma_records_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_status_history" ADD CONSTRAINT "rma_status_history_rma_id_rma_records_id_fk" FOREIGN KEY ("rma_id") REFERENCES "public"."rma_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rma_status_history" ADD CONSTRAINT "rma_status_history_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "serialized_units" ADD CONSTRAINT "serialized_units_rma_line_item_id_rma_line_items_id_fk" FOREIGN KEY ("rma_line_item_id") REFERENCES "public"."rma_line_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "serialized_units" ADD CONSTRAINT "serialized_units_current_location_id_warehouse_locations_id_fk" FOREIGN KEY ("current_location_id") REFERENCES "public"."warehouse_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_picks" ADD CONSTRAINT "shipment_picks_shipment_item_id_outbound_shipment_items_id_fk" FOREIGN KEY ("shipment_item_id") REFERENCES "public"."outbound_shipment_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_picks" ADD CONSTRAINT "shipment_picks_serialized_unit_id_serialized_units_id_fk" FOREIGN KEY ("serialized_unit_id") REFERENCES "public"."serialized_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_picks" ADD CONSTRAINT "shipment_picks_location_id_warehouse_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."warehouse_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_picks" ADD CONSTRAINT "shipment_picks_picked_by_users_id_fk" FOREIGN KEY ("picked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_ebay_account_assignments" ADD CONSTRAINT "user_ebay_account_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_ebay_account_assignments" ADD CONSTRAINT "user_ebay_account_assignments_ebay_account_id_ebay_accounts_id_fk" FOREIGN KEY ("ebay_account_id") REFERENCES "public"."ebay_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_warehouse_location_assignments" ADD CONSTRAINT "user_warehouse_location_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_warehouse_location_assignments" ADD CONSTRAINT "user_warehouse_location_assignments_warehouse_location_id_warehouse_locations_id_fk" FOREIGN KEY ("warehouse_location_id") REFERENCES "public"."warehouse_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_accounts_user_id" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_accounts_provider" ON "accounts" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "idx_att_entity" ON "attachments" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "idx_att_uploader" ON "attachments" USING btree ("uploaded_by");--> statement-breakpoint
CREATE INDEX "idx_att_created_at" ON "attachments" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_actor_id" ON "audit_logs" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_action" ON "audit_logs" USING btree ("action");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_entity" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "idx_audit_logs_created_at" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_disp_appr_rma" ON "disposition_approvals" USING btree ("rma_id");--> statement-breakpoint
CREATE INDEX "idx_disp_appr_status" ON "disposition_approvals" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_disp_appr_requester" ON "disposition_approvals" USING btree ("requested_by");--> statement-breakpoint
CREATE INDEX "idx_disp_appr_approver" ON "disposition_approvals" USING btree ("approved_by");--> statement-breakpoint
CREATE INDEX "idx_disp_item_appr" ON "disposition_items" USING btree ("disposition_approval_id");--> statement-breakpoint
CREATE INDEX "idx_disp_item_line" ON "disposition_items" USING btree ("rma_line_item_id");--> statement-breakpoint
CREATE INDEX "idx_disp_item_channel" ON "disposition_items" USING btree ("disposition_channel");--> statement-breakpoint
CREATE INDEX "idx_disp_item_executed" ON "disposition_items" USING btree ("is_executed");--> statement-breakpoint
CREATE INDEX "idx_disp_item_vendor_rma" ON "disposition_items" USING btree ("vendor_rma_number");--> statement-breakpoint
CREATE INDEX "idx_ebay_accounts_name" ON "ebay_accounts" USING btree ("account_name");--> statement-breakpoint
CREATE INDEX "idx_ebay_accounts_code" ON "ebay_accounts" USING btree ("account_code");--> statement-breakpoint
CREATE INDEX "idx_external_vendors_code" ON "external_vendors" USING btree ("vendor_code");--> statement-breakpoint
CREATE INDEX "idx_external_vendors_name" ON "external_vendors" USING btree ("vendor_name");--> statement-breakpoint
CREATE INDEX "idx_insp_line_item" ON "inspection_sessions" USING btree ("rma_line_item_id");--> statement-breakpoint
CREATE INDEX "idx_insp_inspector" ON "inspection_sessions" USING btree ("inspector_id");--> statement-breakpoint
CREATE INDEX "idx_insp_category" ON "inspection_sessions" USING btree ("category");--> statement-breakpoint
CREATE INDEX "idx_insp_grade" ON "inspection_sessions" USING btree ("appearance_grade");--> statement-breakpoint
CREATE INDEX "idx_balance_sku" ON "inventory_balances" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "idx_balance_location" ON "inventory_balances" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "idx_balance_state" ON "inventory_balances" USING btree ("state");--> statement-breakpoint
CREATE INDEX "idx_mov_ser_unit" ON "inventory_movement_serialized_items" USING btree ("serialized_unit_id");--> statement-breakpoint
CREATE INDEX "idx_mov_sku" ON "inventory_movements" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "idx_mov_source_ref" ON "inventory_movements" USING btree ("source_reference_type","source_reference_id");--> statement-breakpoint
CREATE INDEX "idx_mov_actor" ON "inventory_movements" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "idx_mov_idempotency" ON "inventory_movements" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "idx_mov_created_at" ON "inventory_movements" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_mov_type" ON "inventory_movements" USING btree ("movement_type");--> statement-breakpoint
CREATE INDEX "idx_shp_item_shipment" ON "outbound_shipment_items" USING btree ("shipment_id");--> statement-breakpoint
CREATE INDEX "idx_shp_item_sku" ON "outbound_shipment_items" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "idx_shp_number" ON "outbound_shipments" USING btree ("shipment_number");--> statement-breakpoint
CREATE INDEX "idx_shp_status" ON "outbound_shipments" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_shp_tracking" ON "outbound_shipments" USING btree ("tracking_number");--> statement-breakpoint
CREATE INDEX "idx_shp_order_id" ON "outbound_shipments" USING btree ("external_order_id");--> statement-breakpoint
CREATE INDEX "idx_shp_account_id" ON "outbound_shipments" USING btree ("ebay_account_id");--> statement-breakpoint
CREATE INDEX "idx_shp_created_at" ON "outbound_shipments" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_rcv_item_session" ON "physical_receiving_items" USING btree ("receiving_session_id");--> statement-breakpoint
CREATE INDEX "idx_rcv_item_line" ON "physical_receiving_items" USING btree ("rma_line_item_id");--> statement-breakpoint
CREATE INDEX "idx_rcv_session_rma" ON "physical_receiving_sessions" USING btree ("rma_id");--> statement-breakpoint
CREATE INDEX "idx_rcv_session_receiver" ON "physical_receiving_sessions" USING btree ("received_by");--> statement-breakpoint
CREATE INDEX "idx_rcv_session_tracking" ON "physical_receiving_sessions" USING btree ("delivery_tracking_number");--> statement-breakpoint
CREATE INDEX "idx_rcv_session_created" ON "physical_receiving_sessions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_rma_line_rma_id" ON "rma_line_items" USING btree ("rma_id");--> statement-breakpoint
CREATE INDEX "idx_rma_line_sku" ON "rma_line_items" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "idx_rma_line_item_id" ON "rma_line_items" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "idx_rma_number" ON "rma_records" USING btree ("rma_number");--> statement-breakpoint
CREATE INDEX "idx_rma_account_id" ON "rma_records" USING btree ("ebay_account_id");--> statement-breakpoint
CREATE INDEX "idx_rma_order_id" ON "rma_records" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "idx_rma_return_request" ON "rma_records" USING btree ("return_request_id");--> statement-breakpoint
CREATE INDEX "idx_rma_tracking" ON "rma_records" USING btree ("tracking_number");--> statement-breakpoint
CREATE INDEX "idx_rma_status" ON "rma_records" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_rma_buyer_user" ON "rma_records" USING btree ("buyer_username");--> statement-breakpoint
CREATE INDEX "idx_rma_created_at" ON "rma_records" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_rma_status_hist_rma" ON "rma_status_history" USING btree ("rma_id");--> statement-breakpoint
CREATE INDEX "idx_rma_status_hist_actor" ON "rma_status_history" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "idx_rma_status_hist_created" ON "rma_status_history" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_ser_sku" ON "serialized_units" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "idx_ser_serial" ON "serialized_units" USING btree ("serial_number");--> statement-breakpoint
CREATE INDEX "idx_ser_imei1" ON "serialized_units" USING btree ("imei_1");--> statement-breakpoint
CREATE INDEX "idx_ser_imei2" ON "serialized_units" USING btree ("imei_2");--> statement-breakpoint
CREATE INDEX "idx_ser_loc_state" ON "serialized_units" USING btree ("current_location_id","current_state");--> statement-breakpoint
CREATE INDEX "idx_ser_rma_line" ON "serialized_units" USING btree ("rma_line_item_id");--> statement-breakpoint
CREATE INDEX "idx_sessions_user_id" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_sessions_token" ON "sessions" USING btree ("token");--> statement-breakpoint
CREATE INDEX "idx_sessions_expires_at" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_pick_item_id" ON "shipment_picks" USING btree ("shipment_item_id");--> statement-breakpoint
CREATE INDEX "idx_pick_ser_unit" ON "shipment_picks" USING btree ("serialized_unit_id");--> statement-breakpoint
CREATE INDEX "idx_pick_location" ON "shipment_picks" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "idx_pick_actor" ON "shipment_picks" USING btree ("picked_by");--> statement-breakpoint
CREATE INDEX "idx_two_factors_user_id" ON "two_factors" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_two_factors_secret" ON "two_factors" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "idx_user_ebay_user_id" ON "user_ebay_account_assignments" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_user_ebay_account_id" ON "user_ebay_account_assignments" USING btree ("ebay_account_id");--> statement-breakpoint
CREATE INDEX "idx_user_loc_user_id" ON "user_warehouse_location_assignments" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_user_loc_location_id" ON "user_warehouse_location_assignments" USING btree ("warehouse_location_id");--> statement-breakpoint
CREATE INDEX "idx_users_email" ON "users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "idx_users_status" ON "users" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_users_role" ON "users" USING btree ("role");--> statement-breakpoint
CREATE INDEX "idx_verifications_identifier" ON "verifications" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "idx_warehouse_locations_code" ON "warehouse_locations" USING btree ("code");--> statement-breakpoint
CREATE INDEX "idx_warehouse_locations_barcode" ON "warehouse_locations" USING btree ("barcode");--> statement-breakpoint
CREATE INDEX "idx_warehouse_locations_type" ON "warehouse_locations" USING btree ("location_type");