# Database Reference

## Schema Source

The Drizzle schema in `src/lib/db/schema.ts` currently defines 36 PostgreSQL tables and 16 native enums. Domain status and movement values are shared from `src/lib/*/states.ts` where applicable. The schema and committed migrations under `drizzle/` are the sources of truth.

## Table Groups

- **Authentication:** `users`, `sessions`, `accounts`, `verifications`, `two_factors`, `user_permission_overrides`
- **Accounts and warehouse:** `ebay_accounts`, `user_ebay_account_assignments`, `warehouse_locations`, `user_warehouse_location_assignments`, `external_vendors`
- **RMA and receiving:** `rma_sequences`, `rma_records`, `rma_line_items`, `rma_status_history`, `physical_receiving_sessions`, `physical_receiving_items`
- **Inspection and disposition:** `inspection_sessions`, `disposition_approvals`, `disposition_items`
- **Inventory:** `inventory_products`, `inventory_balances`, `inventory_movements`, `serialized_units`, `inventory_movement_serialized_items`
- **Shipping:** `shipment_sequences`, `outbound_shipments`, `outbound_shipment_items`, `shipment_picks`
- **Supporting records:** `legacy_rma_line_item_metadata`, `legacy_inspection_metadata`, `legacy_serialized_unit_imeis`, `attachments`, `audit_logs`, `notifications`, `notification_preferences`

## Integrity

The schema uses foreign keys, unique indexes, and check constraints for relational and quantity invariants. Inventory changes are recorded in `inventory_movements` and applied to balances within the same transaction. RMA status changes are written to `rma_status_history`. Docker initializes the append-only audit-log trigger from `docker/postgres/init-audit-trigger.sql`.

## Migrations

```bash
# Generate a reviewed migration from the schema changes
pnpm db:generate

# Apply committed migrations to the configured database
pnpm db:migrate
```

The migration that changes the default for `rma_line_items.is_serialized` affects new rows. It does not rewrite existing records or invent serial numbers for them.
