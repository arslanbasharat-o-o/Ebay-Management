# Project: TX Parts Enterprise System

## Architecture
TX Parts is a modular monolithic enterprise internal business operations application built for multi-account eBay operations, RMA management, warehouse physical receiving, multi-criteria hardware inspection, split disposition approval, authoritative immutable inventory ledger, and outbound warehouse shipping/dispatch.

### Technology Stack
- **Framework & Frontend**: Next.js 15+ (App Router), React 19, TypeScript strict mode, Tailwind CSS 4, shadcn/ui (New York style), Lucide icons.
- **Database & ORM**: PostgreSQL 18, Drizzle ORM with TypeScript schema definitions, check constraints, composite unique indexes, and PostgreSQL enums.
- **Cache & In-Memory Store**: Redis for fast session sliding window timeouts, instant session revocation pub/sub, and operational counters.
- **Authentication & Security**: Better Auth with Drizzle adapter, mandatory TOTP 2FA, Argon2id password hashing, disabled public signup, 30-minute idle session timeout, 12-hour absolute session lifetime, dual-layer instant session revocation, server-side custom RBAC with account-level (10-15 accounts) and warehouse location-level scoping, separation of duties, and append-only immutable audit logging with recursive secret redaction.
- **Object Storage**: Private S3-compatible storage (MinIO in local/Docker, AWS S3 / Cloudflare R2 in production) using Pre-Signed PUT/GET URLs with short expiration.
- **Deployment & Infrastructure**: Docker Compose multi-service architecture (web, postgres, redis, minio, caddy), Caddy automated HTTPS reverse proxy, structured logging, health checks, automated encrypted daily backup (`backup.sh`) and non-destructive restore validation (`restore-test.sh`) scripts, demonstration seed dataset.

---

## Feature Inventory
Every feature from the survey phase is inventoried below with an assigned milestone and authoritative source.

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| F01 | Next.js App Router Monolith | Next.js 15+, React 19, TypeScript strict, Tailwind 4, shadcn/ui New York style | M1 | Survey 3 / R7 |
| F02 | Containerized Docker Infrastructure | Docker Compose with private Postgres 18, Redis, MinIO, Caddy HTTPS proxy | M1 | Survey 3 / R7 |
| F03 | Automated Backup & Restore Verification | Encrypted daily DB/file backup scripts (`backup.sh`) and restore test (`restore-test.sh`) | M1 | Survey 3 / R7 |
| F04 | Better Auth & Disabled Public Signup | Disable registration; admin-only user provisioning; Argon2id password hashing | M1 | Survey 3 / R5 |
| F05 | Mandatory TOTP 2FA Enrollment | Compulsory TOTP 2FA enrollment on initial login; QR code setup and verification | M1 | Survey 3 / R5 |
| F06 | Session Lifecycle & Idle/Absolute Timeout | 30-minute idle sliding timeout, 12-hour absolute maximum lifetime | M1 | Survey 3 / R5 |
| F07 | Instant Session Revocation Engine | Deactivation or MFA reset immediately purges Redis tokens and PostgreSQL sessions | M1 | Survey 3 / R5 |
| F08 | Custom 8-Role Server-Side RBAC | Super Admin, Ops Mgr, eBay Operator, Receiving, Inspector, Inventory, Shipping, Viewer | M1 | Survey 3 / R5 |
| F09 | Account-Level & Location-Level Scoping | Scoping filters restricting eBay operators to assigned accounts and warehouse zones | M1 | Survey 3 / R5 |
| F10 | Separation of Duties (SoD) Engine | Enforces: inspector != disposition approver, dedicated scrap approver, etc. | M1 | Survey 3 / R5 |
| F11 | Append-Only Audit Logging & Redaction | DB trigger preventing updates/deletions on audit_logs; recursive credential redaction | M1 | Survey 3 / R5 |
| F12 | Comprehensive Enterprise Demo Seed | 12 eBay accounts, 8 role users, warehouse locations, categories, vendors seed data | M1 | Survey 3 / R7 |
| F13 | Complete Relational Drizzle Schema | 20 tables, 12 PostgreSQL enums, relations, foreign keys, check constraints, indexes | M2 | Survey 1 / R3 |
| F14 | Gapless Sequential RMA Numbering | Year-partitioned row-level locked sequence generator (`RMA-YYYY-XXXXXX`) | M2 | Survey 1 / R1 |
| F15 | Authoritative Immutable Inventory Ledger | Append-only `inventory_movements` ledger recording movement ID, states, actor, reason | M2 | Survey 1 / R3 |
| F16 | Materialized Balance Cache & Concurrency | `inventory_balances` table with `SELECT ... FOR UPDATE` deterministic row locking | M2 | Survey 1 / R3 |
| F17 | Negative Stock & Idempotency Guards | DB check constraints (`quantity_on_hand >= 0`), universal unique idempotency keys | M2 | Survey 1 / R3 |
| F18 | Serialized / IMEI Unit Tracking | `serialized_units` entity with IMEI1, IMEI2, serial number, location, and state tracking | M2 | Survey 1 / R3 |
| F19 | Multi-Account eBay Management (10-15) | Support 10-15 manual accounts, account directory, transaction history links | M3 | Survey 2 / R1 |
| F20 | 12-State RMA Lifecycle State Machine | Full state machine (Draft to Completed/Cancelled) with transitions and audit logging | M3 | Survey 2 / R1 |
| F21 | Account-Scoped Duplicate Return Request Protection | Unique constraint `(ebay_account_id, return_request_id)` preventing duplicate returns | M3 | Survey 2 / R1 |
| F22 | Duplicate Tracking & RMA Detection | Global tracking index with duplicate warning modal and audited supervisor override | M3 | Survey 2 / R1 |
| F23 | Inbound PDF/Image Label Secure S3 Upload | Private pre-signed S3 upload and time-limited signed URL viewing for return labels | M3 | Survey 2 / R1 |
| F24 | Carrier Decoupling & Physical Receiving Confirmation | Carrier status does not confirm receipt; operator scan moves stock into QUARANTINE | M3 | Survey 2 / R2 |
| F25 | Package Condition & Line Discrepancy Engine | Package condition checks (intact/damaged), received vs expected quantities (short/over/wrong) | M3 | Survey 2 / R2 |
| F26 | Multi-Criteria Inspection Checklists | General criteria: SKU, model, IMEI/serial, appearance, cosmetic/functional grading, photos | M4 | Survey 2 / R2 |
| F27 | 9 Category-Specific Inspection Checklists | LCDs, batteries, charge ports, cameras, speakers, flex cables, back glass, small parts, devices | M4 | Survey 2 / R2 |
| F28 | Split Disposition Matrix (6 Channels) | Restock, Relist on eBay, Vendor Return, Repair, Scrap, Hold split distribution | M4 | Survey 2 / R2 |
| F29 | Conservation of Quantity Constraint | Programmatic & DB invariant: $\sum Q_{disp} \le Q_{received}$ | M4 | Survey 2 / R2 |
| F30 | Inspector Self-Approval Prohibition | Inspector recommendation cannot self-approve disposition (HTTP 409 SoD guard) | M4 | Survey 2 / R2 |
| F31 | Designated Authorized Scrap Approver | Scrap channel requires explicit authorized approver permission and audited write-off | M4 | Survey 2 / R2 |
| F32 | Double-Selling Prevention on Relist | Relisted inventory locked in `RESERVED_FOR_LISTING` state, excluded from available stock | M4 | Survey 2 / R2 |
| F33 | Outbound Shipment Order Stock Reservation | Shipment creation reserves stock from `AVAILABLE` to `RESERVED_FOR_SHIPMENT` | M5 | Survey 2 / R4 |
| F34 | Item-by-Item Barcode Wedge Picking | USB wedge scanner verification, SKU/serial matching, line verification | M5 | Survey 2 / R4 |
| F35 | Partial Pick Handling & Packing Block | Strict guard: shipment blocked from packed/dispatched if required items are missing | M5 | Survey 2 / R4 |
| F36 | Packing Workflow & Label Attachment | Box type, weight, package count, shipping label attachment via private S3 | M5 | Survey 2 / R4 |
| F37 | Idempotent Dispatch Confirmation | Outbound ledger deduction with idempotency key, preventing repeated stock deductions | M5 | Survey 2 / R4 |
| F38 | Shipment Cancellation Stock Release | Cancelling allocated shipment releases reserved stock back to `AVAILABLE` | M5 | Survey 2 / R4 |
| F39 | External Vendors Directory | Vendor directory with contact details, RMA policies, and linked transaction history | M6 | Survey 3 / R6 |
| F40 | Global Search Across 9 Identifiers | B-Tree and Trigram GIN indexed search across RMA, Return ID, Order ID, Item ID, SKU, Tracking, IMEI, Serial, Shipment, Vendor RMA | M6 | Survey 3 / R6 |
| F41 | Account-Scoped Search Filtering | Search results strictly filtered by user's assigned eBay seller accounts | M6 | Survey 3 / R6 |
| F42 | Real-Time Dashboard & Role Work Queues | Live management KPI dashboard and work queues for eBay, receiving, inspection, inventory, shipping | M6 | Survey 3 / R6 |
| F43 | In-App Lifecycle Notifications | Event notifications for status transitions, receiving arrivals, pending approvals, dispatch | M6 | Survey 3 / R6 |
| F44 | 19 Operational Reports (R1 to R19) | All 19 reports with date filters, print layouts, and streaming CSV/XLSX exports | M6 | Survey 3 / R6 |
| F45 | E2E Integration & Dual-Track Verification | 100% pass of Tiers 1-4 E2E Playwright tests + Tier 5 Adversarial Coverage Hardening | M7 | Project Arch |

---

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Foundation, Infrastructure & Security/Auth Layer | F01–F12: Project scaffold, Next.js, Tailwind 4, shadcn/ui, Docker Compose, PostgreSQL 18, Redis, MinIO, Caddy, Better Auth with mandatory TOTP 2FA, session lifecycle, RBAC, SoD engine, audit logging, backup/restore scripts, demo seed data. | None | DONE |
| M2 | Core Data Layer, Sequential RMA Generator & Immutable Inventory Ledger | F13–F18: Drizzle schema (20 tables, 12 enums), gapless sequential RMA number generator (`rma_sequences`), authoritative immutable inventory ledger (`inventory_movements`), materialized balances (`inventory_balances`), concurrency control, negative stock prevention, idempotency keys, serialized/IMEI tracking, barcode wedge utilities. | M1 | DONE |
| M3 | Multi-Account eBay RMA Lifecycle, Physical Receiving & Quarantine Dock | F19–F25: eBay accounts management, 12-state RMA lifecycle, account-scoped duplicate return protection, duplicate tracking warnings, private S3 label uploads, physical receiving confirmation decoupled from carrier updates, package condition & counts, line discrepancy tracking, quarantine stock isolation. | M2 | DONE |
| M4 | Multi-Criteria Inspection Checklists & Split Disposition Approvals | F26–F32: Inspection station workflows, cosmetic/functional grading, IMEI/serial validation, 9 hardware category checklists, split disposition matrix (6 channels), $\sum Q_{disp} \le Q_{received}$ constraint, separation of duties (inspector != approver), scrap approver guard, relist double-selling prevention (`RESERVED_FOR_LISTING`). | M3 | IN_PROGRESS |
| M5 | Outbound Warehouse Shipping, Picking & Dispatch | F33–F38: Outbound shipment creation with stock reservation (`RESERVED_FOR_SHIPMENT`), item-by-item barcode wedge picking, partial pick blocking, packing with package counts/labels, idempotent dispatch confirmation deducting stock, shipment cancellation releasing stock. | M2, M4 | PLANNED |
| M6 | Operations Management, Global Search, Real-Time Dashboards & 19 Operational Reports | F39–F44: External vendors directory, global search across 9 identifiers with account scoping, consolidated management dashboard, role-specific work queues, in-app notifications, all 19 operational reports with date filters, print layouts, and CSV/XLSX streaming exports. | M3, M4, M5 | PLANNED |
| M7 | Final E2E Integration, Full Test Suite Pass & Adversarial Hardening | F45: Integration of all modules, Phase 1 (100% pass of Tiers 1-4 E2E Playwright test suite from E2E Testing Track) + Phase 2 (Tier 5 adversarial coverage hardening with Challengers). | M1, M2, M3, M4, M5, M6, TEST_READY | PLANNED |

---

## Interface Contracts

### 1. Auth & RBAC Guard (`src/lib/auth`) ↔ All Modules
- **Types**:
  ```typescript
  export interface ValidatedSession {
    userId: string;
    sessionId: string;
    role: "SUPER_ADMIN" | "OPERATIONS_MANAGER" | "EBAY_ACCOUNT_OPERATOR" | "RECEIVING_OPERATOR" | "INSPECTOR" | "INVENTORY_CONTROLLER" | "SHIPPING_OPERATOR" | "VIEWER_AUDITOR";
    email: string;
    assignedAccountIds: string[];
    assignedLocationIds: string[];
  }
  ```
- **Functions**:
  - `validateAndTouchSession(sessionToken: string): Promise<ValidatedSession | null>`
  - `revokeAllUserSessions(userId: string, reason: string): Promise<void>`
  - `assertAccountAccess(user: ValidatedSession, targetAccountId: string): void`
  - `assertRole(user: ValidatedSession, allowedRoles: string[]): void`

### 2. RMA Number Generator (`src/lib/db/sequences.ts`) ↔ RMA Module
- **Functions**:
  - `getNextRmaNumber(tx: DrizzleTransaction, year?: number): Promise<string>`
  - Guarantees `RMA-YYYY-XXXXXX` format with zero gaps and zero race collisions under concurrent transactions via row-level locks on `rma_sequences`.

### 3. Authoritative Inventory Ledger (`src/lib/inventory/ledger.ts`) ↔ All Operations Modules
- **Types**:
  ```typescript
  export interface ExecuteMovementParams {
    sku: string;
    quantity: number;
    sourceLocationId?: string;
    sourceState?: InventoryState;
    destinationLocationId?: string;
    destinationState?: InventoryState;
    movementType: MovementType;
    sourceReferenceType: "RMA_RECEIVING" | "DISPOSITION" | "SHIPMENT" | "CYCLE_COUNT_ADJUSTMENT" | "VENDOR_RETURN";
    sourceReferenceId: string;
    actorId: string;
    approvalReference?: string;
    reason: string;
    idempotencyKey: string;
    notes?: string;
    serializedUnitIds?: string[];
  }
  ```
- **Functions**:
  - `executeInventoryMovement(params: ExecuteMovementParams): Promise<InventoryMovement>`
  - Atomically updates `inventory_balances` with row-level locks in deterministic order and appends to `inventory_movements`. Throws `InsufficientStockError` if balance < requested.

### 4. RMA Lifecycle & Receiving (`src/lib/rma`) ↔ Inspection & Inventory
- **Functions**:
  - `transitionRmaStatus(tx: DrizzleTransaction, rmaId: string, toStatus: RmaStatus, actorId: string, reason: string, notes?: string): Promise<RmaRecord>`
  - `confirmPhysicalReceiving(params: PhysicalReceivingParams): Promise<PhysicalReceivingSession>`
  - Moves physically received stock directly into `QUARANTINE` state at receiving location; creates `inventory_movements` with type `RECEIVING_INTO_QUARANTINE`.

### 5. Inspection & Disposition (`src/lib/disposition`) ↔ Inventory & eBay
- **Functions**:
  - `submitInspectionChecklist(params: SubmitInspectionParams): Promise<InspectionChecklist>`
  - `validateAndApproveDisposition(params: ApproveDispositionParams): Promise<DispositionApproval>`
  - Enforces:
    - $\sum Q_{disp} \le Q_{received}$
    - `params.approverId !== inspection.inspectorId` (Separation of duties)
    - If `type === 'SCRAP'`, `user.hasPermission('CAN_APPROVE_SCRAP') === true`
    - If `type === 'RELIST_EBAY'`, target inventory state = `RESERVED_FOR_LISTING`

### 6. Outbound Shipping (`src/lib/shipping`) ↔ Inventory Ledger
- **Functions**:
  - `createShipmentOrder(params: CreateShipmentParams): Promise<ShipmentOrder>` (reserves stock: `AVAILABLE` $\to$ `RESERVED_FOR_SHIPMENT`)
  - `verifyPickItem(shipmentId: string, scannedBarcode: string, actorId: string): Promise<PickResult>`
  - `confirmDispatch(shipmentId: string, carrier: string, trackingNumber: string, actorId: string, idempotencyKey: string): Promise<ShipmentOrder>` (deducts stock: `RESERVED_FOR_SHIPMENT` $\to$ `SHIPPED`)
  - `cancelShipment(shipmentId: string, reason: string, actorId: string): Promise<ShipmentOrder>` (releases stock: `RESERVED_FOR_SHIPMENT` $\to$ `AVAILABLE`)

---

## Code Layout
```
/Users/arslanbasharat/Documents/Ebay RMA system/
├── .agents/                      # Agent metadata (plans, progress, handoffs)
├── docker/                       # Container infrastructure configs
│   ├── Dockerfile                # Multi-stage production Next.js container
│   ├── docker-compose.yml        # Web, PostgreSQL 18, Redis, MinIO, Caddy
│   ├── Caddyfile                 # Caddy HTTPS reverse proxy configuration
│   └── scripts/                  # Operational backup and restore scripts
│       ├── backup.sh             # Encrypted DB and MinIO backup script
│       └── restore-test.sh       # Non-destructive database restore validation
├── src/                          # Application source code
│   ├── app/                      # Next.js App Router (pages and API routes)
│   │   ├── (auth)/               # Login, TOTP 2FA enrollment, verify
│   │   ├── (dashboard)/          # Authenticated application shell
│   │   │   ├── page.tsx          # Real-time consolidated management dashboard
│   │   │   ├── rma/              # RMA management, draft, list, detail, history
│   │   │   ├── receiving/        # Physical receiving station & discrepancy logging
│   │   │   ├── inspection/       # 9 category checklists & grading stations
│   │   │   ├── disposition/      # Split disposition approval & execution
│   │   │   ├── inventory/        # Ledger, stock balances, locations, serialized units
│   │   │   ├── shipping/         # Outbound orders, picking, packing, dispatch
│   │   │   ├── accounts/         # eBay seller accounts directory
│   │   │   ├── vendors/          # External vendors directory
│   │   │   ├── reports/          # 19 operational reports (R1 to R19)
│   │   │   ├── search/           # Global indexed search results
│   │   │   └── admin/            # User provisioning, RBAC, audit log viewer
│   │   └── api/                  # Server-side API endpoints & streaming exports
│   │       ├── auth/             # Better Auth handlers
│   │       ├── rma/              # RMA operations & transitions
│   │       ├── receiving/        # Physical receiving & upload URLs
│   │       ├── inspection/       # Inspection checklists
│   │       ├── disposition/      # Disposition approvals
│   │       ├── inventory/        # Ledger movements & balance queries
│   │       ├── shipping/         # Pick/pack/dispatch APIs
│   │       ├── search/           # Global search query endpoint
│   │       └── reports/          # CSV/XLSX streaming report endpoints
│   ├── components/               # UI Components
│   │   ├── ui/                   # shadcn/ui components (New York style)
│   │   ├── rma/                  # RMA forms, status badges, timelines
│   │   ├── receiving/            # Scan inputs, discrepancy dialogs, photo capture
│   │   ├── inspection/           # Category-specific checklist forms, grading badges
│   │   ├── disposition/          # Split matrix sliders/inputs, approver modals
│   │   ├── inventory/            # Barcode scanning listener, ledger tables
│   │   ├── shipping/             # Pick list runner, packing forms
│   │   ├── reports/              # Report filters, data tables, print layout stylesheets
│   │   └── layout/               # Nav, role work queue switchers, global search bar
│   ├── lib/                      # Core business logic and shared services
│   │   ├── db/                   # Drizzle ORM, schema, relations, sequences, connection
│   │   │   ├── schema.ts         # Complete 20-table schema & 12 enums
│   │   │   ├── relations.ts      # Drizzle relations definitions
│   │   │   ├── sequences.ts      # Gapless RMA sequential number generator
│   │   │   └── index.ts          # DB client instance
│   │   ├── auth/                 # Better Auth instance, TOTP, session guard
│   │   ├── rbac/                 # Roles matrix, account & location scoping guards, SoD
│   │   ├── audit/                # Append-only audit logger & secret redactor
│   │   ├── inventory/            # Authoritative ledger engine, balance locking
│   │   ├── storage/              # MinIO / S3 pre-signed URL generator
│   │   ├── search/               # Global multi-identifier search service
│   │   └── reports/              # 19 report query builders & CSV/XLSX streaming formatters
│   ├── types/                    # Domain TypeScript types & interfaces
│   └── seed/                     # Demonstration seed dataset
│       ├── seed.ts               # Seed runner (12 eBay accounts, 8 users, locations, parts)
│       └── data/                 # Deterministic test dataset
├── tests/                        # Comprehensive test suite
│   ├── unit/                     # Vitest unit tests (state machine, ledger, RBAC, sequences)
│   ├── integration/              # Vitest integration tests with PostgreSQL
│   └── e2e/                      # Playwright end-to-end tests (Tiers 1-4)
├── package.json                  # Dependencies & scripts
├── tsconfig.json                 # TypeScript strict mode configuration
└── drizzle.config.ts             # Drizzle kit configuration
```
