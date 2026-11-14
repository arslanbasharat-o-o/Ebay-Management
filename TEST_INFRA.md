# TX Parts Enterprise E2E Test Suite Infrastructure & Architecture Specification (`TEST_INFRA.md`)

## 1. Executive Summary & Test Philosophy

### 1.1 Objective & Authority
This specification defines the comprehensive, opaque-box, requirement-driven End-to-End (E2E) Testing Track for the **TX Parts Enterprise Platform**. The E2E Test Track exists as an authoritative, independent verification instrument designed to validate every business capability and security constraint specified in:
1. `ORIGINAL_REQUEST.md` (Authoritative User Requirements R1 through R7 and Acceptance Criteria).
2. `PROJECT.md` (System Architecture, Feature Inventory F01–F45, Interface Contracts, and Milestone Definitions).

### 1.2 Core Testing Principles

1. **Opaque-Box & Requirement-Driven**:
   Tests treat the platform as a black box (or grey box at the API/HTTP and database persistence boundaries). Tests are derived strictly from business requirements and user interface / API contracts. Tests never mirror implementation trivia or transient internal state.
2. **Dual-Track Independence**:
   The E2E Test Suite is architected independently from feature implementation. Test suites enforce strict invariants (e.g., negative stock rejection, non-collision gapless sequences, separation of duties) so that regressions, race conditions, or unauthorized bypasses are immediately flagged.
3. **Deterministic State & Total Test Isolation**:
   Every test case must set up its own isolated state (or execute within a well-defined tenant/account seed context), must not rely on execution order from other tests, and must clean up or isolate mutations to guarantee 100% repeatability without flakiness.
4. **Adversarial & Fault-Tolerant Verification**:
   Tests actively exercise boundary conditions, negative inventory attempts, concurrent requests, malformed payloads, special characters (`<script>`, SQL injection tokens, Unicode emoji, whitespace padding), session revocation edges, and privilege escalation attempts.
5. **Progressive Testability**:
   Test suites are organized into modular milestones and tiers. Early milestones (M1 Auth, RBAC, Sessions) can be executed and validated immediately as their respective implementation units land, culminating in complete cross-workflow scenarios in M7.

---

## 2. Test Architecture & Runner Infrastructure

### 2.1 Technology Stack & Tooling

| Component | Technology | Purpose |
|---|---|---|
| **Test Runner & Harness** | Playwright Test (`@playwright/test` v1.49+) | Cross-browser E2E UI automation, headless browser testing, and opaque API request testing |
| **Language & Runtime** | TypeScript 5.7+ / Node.js 24+ | Strict type safety across test fixtures, request payloads, and API assertions |
| **Authentication Fixtures** | Custom Better Auth + `otplib` Fixture | Deterministic TOTP 2FA token generation, session cookie persistence, and role-based test contexts |
| **Database Fixture** | PostgreSQL 18 client (`pg` / Drizzle) | Seed data injection, state verification assertions, and isolated test cleanup |
| **Barcode Input Utility** | Keyboard-Wedge Event Dispatcher | Simulating physical USB wedge barcode scanner inputs with realistic sub-10ms inter-character timing |
| **Object Storage Verification** | AWS SDK S3 client (`@aws-sdk/client-s3`) | Validating pre-signed upload URLs and confirming private object isolation on MinIO |

### 2.2 Directory Layout

The E2E testing framework is structured under `tests/e2e/`:

```
tests/e2e/
├── fixtures/                         # Test fixtures and shared harness utilities
│   ├── auth.fixture.ts               # Better Auth session & TOTP generation helpers
│   ├── db.fixture.ts                 # Database seed, balance check & state cleanup helpers
│   ├── api.fixture.ts                # Opaque HTTP API request helper with auth headers
│   ├── wedge.fixture.ts              # USB barcode scanner keyboard-wedge simulator
│   └── index.ts                      # Unified Playwright test extension exporting custom fixtures
├── tier1-features/                   # Tier 1: Feature coverage (Equivalence classes & happy path, >=5/feat)
│   ├── f04-f07-auth-sessions.spec.ts # Authentication, TOTP 2FA, session lifecycle, revocation
│   ├── f08-f10-rbac-sod.spec.ts      # 8-role RBAC, account/location scoping, separation of duties
│   ├── f11-audit-logging.spec.ts     # Append-only audit logging & redaction
│   ├── f13-f18-inventory-core.spec.ts# Drizzle schema, gapless sequences, immutable ledger, stock balances
│   ├── f19-f23-rma-management.spec.ts# eBay accounts, 12-state RMA machine, duplicate guards, S3 labels
│   ├── f24-f25-receiving.spec.ts     # Carrier decoupling, quarantine dock, package condition, discrepancies
│   ├── f26-f27-inspection.spec.ts    # Multi-criteria inspection & 9 category-specific checklists
│   ├── f28-f32-disposition.spec.ts   # 6-channel split disposition matrix, conservation of quantity, relist
│   ├── f33-f38-shipping.spec.ts      # Outbound orders, wedge picking, partial blocks, idempotent dispatch
│   ├── f39-vendors.spec.ts           # External vendors directory & RMA policy links
│   ├── f40-f41-global-search.spec.ts # Global search across 9 identifiers with account scoping
│   ├── f42-dashboard-queues.spec.ts  # Real-time dashboard KPI metrics & role work queues
│   ├── f43-notifications.spec.ts     # In-app lifecycle notification delivery
│   └── f44-reports.spec.ts           # 19 operational reports (R1 to R19) & streaming CSV/XLSX
├── tier2-boundaries/                 # Tier 2: Boundaries, edge cases, negative limits, concurrency (>=5/feat)
│   ├── auth-security-limits.spec.ts  # Expired TOTP, brute force, replay attacks, session timeouts
│   ├── inventory-concurrency.spec.ts # Negative stock attempts, race condition movements, balance locks
│   ├── rma-receiving-limits.spec.ts  # Duplicate return IDs, tracking collisions, zero/over-receipts
│   ├── disposition-guards.spec.ts    # Over-disposition sums, unauthorized scrap, inspector self-approval
│   └── shipping-guards.spec.ts       # Partial pick bypass attempts, duplicate dispatch, stock double-deduction
├── tier3-combinations/               # Tier 3: Pairwise cross-workflow interactions
│   ├── rma-to-receiving.spec.ts      # RMA creation -> Inbound delivery -> Physical receiving -> Quarantine
│   ├── receiving-to-disposition.spec.ts # Quarantine -> Inspection -> Split disposition validation
│   ├── disposition-to-relist.spec.ts # Disposition -> Reserved for Listing -> eBay relisting workflow
│   └── inventory-to-shipping.spec.ts # Restock -> Outbound order -> Wedge picking -> Dispatch deduction
├── tier4-scenarios/                  # Tier 4: Real-world operational end-to-end scenarios (>=5 full scenarios)
│   ├── scenario-01-complete-lcd-return-restock.spec.ts   # Full flow: LCD RMA -> Receiving -> Inspection -> Restock
│   ├── scenario-02-battery-swelling-scrap.spec.ts        # Battery RMA -> Receiving -> Scrap disposition -> Approver signoff
│   ├── scenario-03-camera-repair-reinspection.spec.ts   # Camera module -> Repair work order -> Technician parts -> Reinspection
│   ├── scenario-04-vendor-rtv-credit-lifecycle.spec.ts   # Defective part -> Vendor RMA link -> Carrier dispatch -> Credit tracking
│   └── scenario-05-multi-account-relist-dispatch.spec.ts # Multi-account RMA -> Relist reservation -> Outbound order dispatch
├── auth-rbac.spec.ts                 # Initial baseline Tier 1 & Tier 2 Auth, TOTP 2FA, and RBAC suite
└── playwright.config.ts              # Playwright configuration (ports, retries, reporters, workers)
```

### 2.3 Runner Commands

| Command | Description |
|---|---|
| `pnpm test:e2e` | Run entire E2E test suite across all 4 tiers |
| `pnpm test:e2e:tier1` | Run Tier 1 Feature Coverage test suites |
| `pnpm test:e2e:tier2` | Run Tier 2 Boundary, Error, and Limit test suites |
| `pnpm test:e2e:tier3` | Run Tier 3 Pairwise Workflow Integration test suites |
| `pnpm test:e2e:tier4` | Run Tier 4 Real-World End-to-End Operational Scenarios |
| `pnpm test:e2e:auth` | Run initial Authentication, TOTP 2FA, and RBAC test suite (`auth-rbac.spec.ts`) |
| `pnpm test:e2e:ui` | Open Playwright Interactive UI Mode for visual inspection and debugging |
| `pnpm test:e2e:report` | Serve HTML test execution and failure artifacts report |

---

## 3. Four-Tier Test Suite Specification

### 3.1 Tier 1: Feature Coverage (Equivalence Classes & Happy Paths)
- **Requirement**: Minimum $\ge 5$ distinct test cases for every feature in the platform (F01 through F45).
- **Scope**: Verifies fundamental contract adherence, valid state transitions, expected API response codes (200 OK, 201 Created), and successful UI element rendering.

### 3.2 Tier 2: Boundary Conditions, Error States & Security Limits
- **Requirement**: Minimum $\ge 5$ distinct test cases for every feature in the platform (F01 through F45).
- **Scope**: Verifies input validation limits, unauthorized access rejection (401/403), database constraints (`CHECK`, `UNIQUE`), transaction rollbacks, race conditions, idle timeouts, and adversarial inputs.

### 3.3 Tier 3: Cross-Feature Workflow Pairwise Combinations
- **Requirement**: Pairwise integration testing across every major boundary between system modules.
- **Key Pairs**:
  1. `RMA Creation (F20)` $\longleftrightarrow$ `Inbound Receiving (F24)`
  2. `Physical Receiving (F24)` $\longleftrightarrow$ `Quarantine Stock Entry (F15)`
  3. `Quarantine Stock (F15)` $\longleftrightarrow$ `Multi-Criteria Inspection (F26)`
  4. `Inspection Complete (F26)` $\longleftrightarrow$ `Split Disposition Allocation (F28)`
  5. `Disposition Restock (F28)` $\longleftrightarrow$ `Available Ledger Balance (F16)`
  6. `Disposition Relist (F28)` $\longleftrightarrow$ `Reserved for Listing Ledger State (F32)`
  7. `Disposition Scrap (F28)` $\longleftrightarrow$ `Dedicated Scrap Approver Signoff (F31)`
  8. `Available Stock (F16)` $\longleftrightarrow$ `Outbound Order Stock Reservation (F33)`
  9. `Stock Reservation (F33)` $\longleftrightarrow$ `Item Barcode Wedge Picking (F34)`
  10. `Pick Completion (F34)` $\longleftrightarrow$ `Idempotent Dispatch Stock Deduction (F37)`
  11. `Shipment Cancellation (F38)` $\longleftrightarrow$ `Reserved Stock Release (F15)`
  12. `Global Search (F40)` $\longleftrightarrow$ `Account Scoping Guard (F41)`
  13. `Audit Logging (F11)` $\longleftrightarrow$ `All Workflow Mutations`

### 3.4 Tier 4: Real-World End-to-End Operational Scenarios
- **Requirement**: Minimum $\ge 5$ comprehensive, multi-step enterprise business scenarios executed sequentially across the entire platform.
- **Scenarios**:
  - **Scenario 1: iPhone OLED Screen Return-to-Restock**
    1. eBay Account Operator creates return for account "TechParts Direct" for iPhone 14 Pro OLED screen.
    2. Sequentially generated `RMA-2026-XXXXXX` assigned.
    3. Return label PDF uploaded to MinIO.
    4. Carrier delivery updated (status `DELIVERED_AWAITING_PHYSICAL_RECEIPT`; stock remains 0).
    5. Receiving Operator physically confirms package receipt (qty: 1, intact), moves unit into `QUARANTINE` at Dock-01.
    6. Inspector claims unit, runs Category Checklist `LCD Assemblies` (digitizer pass, true tone pass, 3D touch pass, cosmetic Grade A).
    7. Operations Manager reviews and approves Restock disposition to Bin `A-01-04`.
    8. Inventory ledger logs `RESTOCK_FROM_INSPECTION`, balance increases from 0 to 1 in `AVAILABLE` state.
    9. Audit log captures full trace with actor IDs.
  - **Scenario 2: Defective Swollen MacBook Battery Scrap & Write-Off**
    1. Return created for MacBook Pro 16" Battery.
    2. Physical receiving confirms swollen battery, assigns hazardous quarantine location `Q-HAZ-01`.
    3. Inspector runs Category Checklist `Batteries` (cycles: 850, physical state: swollen/hazardous, fail). Inspector recommends `SCRAP`.
    4. Inspector attempts to approve scrap; system rejects with HTTP 409 (Separation of Duties).
    5. Super Administrator / Authorized Scrap Approver logs in, reviews photos, and executes scrap approval with reason "Hazardous lithium cell swelling".
    6. Inventory movement logs `SCRAP_WRITE_OFF`, unit moves to `SCRAP` state, ledger balance verified.
  - **Scenario 3: iPad Pro Camera Module Repair & Reinspection**
    1. Return created for iPad Pro 11" Triple Camera module with autofocus failure.
    2. Receiving confirms unit.
    3. Inspector executes Camera checklist (lens clarity: pass, wide sensor: pass, lidar sensor: fail). Inspector recommends `REPAIR`.
    4. Operations Manager approves Repair disposition, generating internal Work Order `WO-2026-0001`.
    5. Technician logs consumed sub-part (Lidar sensor ribbon SKU `SUB-LID-01`, reducing stock by 1).
    6. Technician marks repair complete; system forces unit back to `AWAITING_REINSPECTION`.
    7. Senior Inspector performs reinspection (all pass), approves Restock as Grade B.
  - **Scenario 4: Bulk Defective Charge Ports Return to Vendor (RTV)**
    1. RMA receiving receives 100x USB-C charging ports for Samsung S23.
    2. Inspection tests sample; discovers 40 units fail pin alignment.
    3. Split disposition approved: 60 units Restock (Grade A), 40 units Return to Vendor (RTV).
    4. Operations Manager links RTV units to Vendor "Shenzhen Micro Electronics", linking Vendor RMA `VRMA-9876`.
    5. Carrier tracking attached for vendor return. Outbound vendor return ledger movement executed, deducting quarantine stock.
  - **Scenario 5: Multi-Account Relist, Barcode Picking, and Dispatch**
    1. High-value device (Samsung S24 Ultra, IMEI `354892019283741`) received from RMA.
    2. Inspector grades cosmetic Grade A, functional 100%.
    3. Operations Manager approves disposition `RELIST_EBAY` to target account "TX Refurb Store" with new eBay Item ID `192837465012`.
    4. Stock transitions to `RESERVED_FOR_LISTING` (guaranteed invisible to general outbound stock).
    5. eBay order placed; Outbound Shipping Order created, claiming reserved unit and transitioning to `RESERVED_FOR_SHIPMENT`.
    6. Shipping Operator uses USB wedge scanner to scan IMEI barcode at pack station. Scanned IMEI verified against line item.
    7. Box weighed, tracking number `1Z9999999999999999` assigned, dispatch confirmed.
    8. Inventory ledger logs `SHIPMENT_DISPATCH`, balance drops to 0, status `SHIPPED`.
    9. Repeated dispatch confirmation attempt verified idempotent with no second deduction.

---

## 4. Comprehensive Feature Inventory & 4-Tier Test Mapping (F01 to F45)

The table below maps all 45 platform features from `PROJECT.md` to specific Tier 1, Tier 2, Tier 3, and Tier 4 test case sets.

| Feature ID | Feature Name | Milestone | Tier 1 Tests (Happy Path / Equivalence $\ge 5$) | Tier 2 Tests (Boundaries, Errors, Limits $\ge 5$) | Tier 3 Interaction Pairs | Tier 4 Operational Scenarios |
|---|---|---|---|---|---|---|
| **F01** | Next.js App Router Monolith | M1 | 1. Root route loads application shell<br>2. Health endpoint `/api/health` returns 200 OK<br>3. Static asset delivery with proper headers<br>4. SSR dashboard route renders layout<br>5. Client hydration without console errors | 1. 404 handler for non-existent routes<br>2. 500 error boundary rendering<br>3. Malformed URL query params handling<br>4. Large request payload handling (HTTP 413)<br>5. Method Not Allowed on API routes (HTTP 405) | F01 $\leftrightarrow$ F02, F01 $\leftrightarrow$ F08 | All Scenarios (UI host) |
| **F02** | Containerized Docker Infrastructure | M1 | 1. Docker Compose healthy services check<br>2. Postgres 18 connectivity on internal network<br>3. Redis ping-pong response<br>4. MinIO S3 bucket availability<br>5. Caddy HTTPS reverse proxy routing | 1. Postgres connection retry on startup<br>2. Redis reconnection on temporary drop<br>3. MinIO private bucket public access blocked (403)<br>4. Database container memory limit resilience<br>5. Graceful SIGTERM shutdown handling | F02 $\leftrightarrow$ F03, F02 $\leftrightarrow$ F04 | All Scenarios (Runtime infra) |
| **F03** | Automated Backup & Restore Verification | M1 | 1. `backup.sh` creates encrypted archive<br>2. Backup archive includes DB dump and MinIO objects<br>3. `restore-test.sh` executes against isolated DB<br>4. Restored DB contains identical row counts<br>5. Automated daily cron schedule configuration | 1. `backup.sh` failure alerting on disk full<br>2. Encryption key validation (reject invalid key)<br>3. Restore test rejects corrupted archive<br>4. Non-destructive restore does not touch live DB<br>5. Backup script execution during active writes | F03 $\leftrightarrow$ F02, F03 $\leftrightarrow$ F11 | Disaster recovery verification |
| **F04** | Better Auth & Disabled Public Signup | M1 | 1. Login with valid credentials succeeds<br>2. Public `/api/auth/sign-up` returns HTTP 403 / Disabled<br>3. Super Admin user provisioning creates active user<br>4. Argon2id password hash stored (never plaintext)<br>5. Password reset by Super Admin | 1. Login with invalid password fails (401)<br>2. Login with non-existent user fails (401)<br>3. Disabled user account login blocked (403)<br>4. Brute-force rate limiting after 5 failed attempts<br>5. SQL injection in email input sanitized | F04 $\leftrightarrow$ F05, F04 $\leftrightarrow$ F08 | All Scenarios (Auth baseline) |
| **F05** | Mandatory TOTP 2FA Enrollment | M1 | 1. Initial login redirects to `/two-factor/enroll`<br>2. QR code and base32 secret generated<br>3. Valid 6-digit TOTP token completes enrollment<br>4. Subsequent logins prompt for TOTP code<br>5. Valid TOTP upgrades session to full access | 1. Invalid 6-digit TOTP rejected<br>2. Expired TOTP code (time drift > 30s) rejected<br>3. Reused TOTP code within same window rejected<br>4. Unenrolled user accessing dashboard redirected to enroll<br>5. Super Admin MFA reset forces re-enrollment | F05 $\leftrightarrow$ F06, F05 $\leftrightarrow$ F07 | All Scenarios (Auth gate) |
| **F06** | Session Lifecycle & Idle/Absolute Timeout | M1 | 1. Active user activity slides 30-min idle window<br>2. Redis updates last_active_at timestamp<br>3. Session valid up to 12-hour maximum lifetime<br>4. User logout terminates session immediately<br>5. Multi-tab session synchronization | 1. Idle session > 30 mins expires (redirect to login)<br>2. Session at 12 hours + 1 min rejected even if active<br>3. Tampered session cookie rejected (401)<br>4. Expired token in Redis rejected at DB layer<br>5. Concurrent session limit handling | F06 $\leftrightarrow$ F07, F06 $\leftrightarrow$ F08 | Scenario 1, Scenario 5 |
| **F07** | Instant Session Revocation Engine | M1 | 1. Super Admin deactivates user -> session revoked<br>2. Admin resets user MFA -> all sessions revoked<br>3. Redis session cache key evicted immediately<br>4. PostgreSQL session row deleted/invalidated<br>5. Next request from revoked session returns 401 | 1. Active websocket connection disconnected on revocation<br>2. Revocation pub/sub message propagation<br>3. Simultaneous revocation of multiple active sessions<br>4. Revoked user cannot refresh session token<br>5. Inactive user reactivation requires new login | F07 $\leftrightarrow$ F04, F07 $\leftrightarrow$ F11 | Admin user deactivation tests |
| **F08** | Custom 8-Role Server-Side RBAC | M1 | 1. Super Admin access to all endpoints<br>2. Operations Manager access to ops & approvals<br>3. eBay Operator access to RMA management<br>4. Receiving Operator access to dock receiving<br>5. Inspector access to inspection checklists | 1. Inspector blocked from user administration (403)<br>2. Receiving Operator blocked from approving scrap (403)<br>3. Viewer/Auditor blocked from creating RMAs (403)<br>4. Shipping Operator blocked from editing inventory ledger<br>5. Unauthorized role mutation rejected at API layer | F08 $\leftrightarrow$ F09, F08 $\leftrightarrow$ F10 | All Scenarios (Role checks) |
| **F09** | Account-Level & Location-Level Scoping | M1 | 1. Operator assigned to Account A views Account A RMAs<br>2. Operator assigned to Account B views Account B RMAs<br>3. Warehouse operator assigned to Zone 1 receives Zone 1 items<br>4. Super Admin sees all accounts and locations<br>5. Dynamic account assignment update takes effect | 1. Operator A blocked from viewing Account B RMA (403)<br>2. Operator A creating RMA for Account B rejected (403)<br>3. Unassigned account query returns empty / forbidden<br>4. Cross-location transfer without authorization blocked<br>5. Revoking account assignment immediately blocks access | F09 $\leftrightarrow$ F20, F09 $\leftrightarrow$ F41 | Scenario 5 (Multi-account isolation) |
| **F10** | Separation of Duties (SoD) Engine | M1 | 1. Inspector recommendations recorded without approval<br>2. Distinct Operations Manager approves disposition<br>3. Dedicated scrap approver signs off on scrap<br>4. Receiving operator confirms receipt independently<br>5. Audit log flags conflicting role assignments | 1. Inspector attempting to approve own disposition fails (409)<br>2. User with dual role blocked from approving own inspection<br>3. Non-authorized manager blocked from scrap signoff (403)<br>4. Receiving operator cannot inspect received item in same step<br>5. Tampered request changing approverId rejected | F10 $\leftrightarrow$ F28, F10 $\leftrightarrow$ F31 | Scenario 2 (Scrap approval SoD) |
| **F11** | Append-Only Audit Logging & Redaction | M1 | 1. RMA status change appends audit log record<br>2. Inventory movement appends audit log record<br>3. User login/logout recorded in audit log<br>4. Report export recorded in audit log<br>5. Audit record contains actor, timestamp, entity, diff | 1. SQL UPDATE on `audit_logs` throws DB exception<br>2. SQL DELETE on `audit_logs` throws DB exception<br>3. Passwords and session tokens redacted as `[REDACTED]`<br>4. TOTP secrets redacted in log payloads<br>5. High-volume concurrent mutations append without loss | F11 $\leftrightarrow$ F15, F11 $\leftrightarrow$ F20 | All Scenarios (Audit verification) |
| **F12** | Comprehensive Enterprise Demo Seed | M1 | 1. Seed runner provisions 12 eBay accounts<br>2. Seed runner provisions 8 role users with MFA<br>3. Seed runner creates warehouse locations and bins<br>4. Seed runner populates parts catalog & categories<br>5. Deterministic test dataset reproducible on reset | 1. Seed runner executed twice does not duplicate rows<br>2. Foreign key integrity maintained across all seed rows<br>3. Seed user credentials match documented test logins<br>4. Seed warehouse locations match physical taxonomy<br>5. Demo seed segregated from production configurations | F12 $\leftrightarrow$ F08, F12 $\leftrightarrow$ F13 | Test Harness Base Setup |
| **F13** | Complete Relational Drizzle Schema | M2 | 1. All 20 tables created with correct column types<br>2. All 12 PostgreSQL enums registered<br>3. Foreign key constraints enforce referential integrity<br>4. Check constraints validate allowed values<br>5. Unique indexes prevent duplicate natural keys | 1. Foreign key violation on delete RESTRICT/CASCADE<br>2. Invalid enum string rejected by PostgreSQL<br>3. NULL value in NOT NULL column rejected<br>4. Schema migration script applies cleanly to blank DB<br>5. Index scan verification on primary search keys | F13 $\leftrightarrow$ F15, F13 $\leftrightarrow$ F20 | All Scenarios (Schema base) |
| **F14** | Gapless Sequential RMA Numbering | M2 | 1. First RMA of year formatted `RMA-2026-000001`<br>2. Sequential allocation increments sequentially<br>3. Year rollover increments year partition `RMA-2027-000001`<br>4. Row lock on `rma_sequences` ensures serialization<br>5. Committed RMA retains sequential number | 1. Transaction rollback does not leave number gap<br>2. Concurrent 10x RMA generation generates gapless set<br>3. Direct manual insert with existing number fails (UNIQUE)<br>4. Negative or out-of-range sequence value rejected<br>5. Sequence table row cannot be deleted while RMAs exist | F14 $\leftrightarrow$ F20, F14 $\leftrightarrow$ F21 | Scenario 1, Scenario 5 |
| **F15** | Authoritative Immutable Inventory Ledger | M2 | 1. Movement appends row to `inventory_movements`<br>2. Movement specifies SKU, qty, src/dest location & state<br>3. Movement records movement_type, actor, reason<br>4. Balance changes match movement quantity exactly<br>5. Historical movements query returns complete trace | 1. SQL UPDATE on `inventory_movements` throws DB exception<br>2. SQL DELETE on `inventory_movements` throws DB exception<br>3. Movement with zero quantity rejected (`qty > 0`)<br>4. Movement with missing idempotency key rejected<br>5. Movement with missing source reference rejected | F15 $\leftrightarrow$ F16, F15 $\leftrightarrow$ F17 | All Scenarios (Ledger tracking) |
| **F16** | Materialized Balance Cache & Concurrency | M2 | 1. Balance table tracks `(sku, location_id, state)`<br>2. Receiving moves stock to `QUARANTINE` balance<br>3. Restock moves stock to `AVAILABLE` balance<br>4. Outbound reservation increments `quantity_allocated`<br>5. Deterministic row locking order prevents deadlocks | 1. `SELECT ... FOR UPDATE` serializes concurrent movements<br>2. High-concurrency 20x parallel stock deductions execute safely<br>3. Allocated quantity exceeding on-hand rejected (`allocated <= on_hand`)<br>4. Missing balance row initialized atomically<br>5. Deadlock simulation between 2 SKUs resolves cleanly | F16 $\leftrightarrow$ F15, F16 $\leftrightarrow$ F17 | Scenario 1, Scenario 5 |
| **F17** | Negative Stock & Idempotency Guards | M2 | 1. Deducting stock leaves non-negative on-hand<br>2. Re-sending identical movement returns cached result<br>3. Unique constraint on `idempotency_key` prevents dupes<br>4. Idempotent retry does not duplicate ledger movement<br>5. DB check constraint `quantity_on_hand >= 0` active | 1. Movement deducting more than on-hand throws `InsufficientStockError`<br>2. DB check constraint throws code 23514 on negative balance<br>3. Duplicate idempotency key with different payload rejected (409)<br>4. Concurrent duplicate requests execute exactly once<br>5. Race condition to claim last remaining unit allows only 1 | F17 $\leftrightarrow$ F15, F17 $\leftrightarrow$ F37 | Scenario 5 (Concurrency guards) |
| **F18** | Serialized / IMEI Unit Tracking | M2 | 1. Unit registered with IMEI1, IMEI2, and Serial Number<br>2. Unit location and state updated with movements<br>3. Unit history query returns chronological lifecycle<br>4. Barcode scan looks up exact serialized unit<br>5. Serialized unit attached to RMA line item | 1. Duplicate IMEI registration rejected (UNIQUE constraint)<br>2. Duplicate Serial Number within SKU rejected<br>3. Serialized unit moved to invalid location rejected<br>4. Moving non-existent serial unit throws 404<br>5. Moving unit currently in `SHIPPED` state rejected | F18 $\leftrightarrow$ F15, F18 $\leftrightarrow$ F26 | Scenario 1, Scenario 5 |
| **F19** | Multi-Account eBay Management (10-15) | M3 | 1. Directory lists all 10-15 configured eBay accounts<br>2. Account details include store name, seller ID, policies<br>3. Filter RMAs by specific eBay account<br>4. Account transaction history links to RMAs<br>5. Active/inactive account status toggle | 1. Adding account with duplicate seller ID rejected<br>2. Inactive account cannot accept new RMAs<br>3. Account deletion blocked if linked RMAs exist<br>4. Operator assigned to Account 1 cannot view Account 2<br>5. Account name with special characters rendered safely | F19 $\leftrightarrow$ F09, F19 $\leftrightarrow$ F20 | Scenario 5 (Multi-account ops) |
| **F20** | 12-State RMA Lifecycle State Machine | M3 | 1. RMA created in `DRAFT` status<br>2. Valid transition: `DRAFT` $\to$ `ACCEPTED`<br>3. Valid transition: `ACCEPTED` $\to$ `AWAITING_SHIPMENT`<br>4. Valid transition: `AWAITING_SHIPMENT` $\to$ `IN_TRANSIT`<br>5. Transition logs actor, old status, new status, reason | 1. Illegal transition (e.g. `DRAFT` $\to$ `COMPLETED`) rejected (400)<br>2. Transition from terminal `CANCELLED` rejected<br>3. Transition from terminal `COMPLETED` rejected<br>4. Transition without required actor ID rejected<br>5. Concurrent conflicting transitions serialized | F20 $\leftrightarrow$ F11, F20 $\leftrightarrow$ F24 | All Scenarios (RMA state) |
| **F21** | Account-Scoped Duplicate Return Protection | M3 | 1. Create return with unique Return Request ID succeeds<br>2. Return Request ID "RET-001" allowed in Account A<br>3. Return Request ID "RET-001" allowed in Account B<br>4. Composite unique constraint `(ebay_account_id, return_request_id)`<br>5. Informative error returned on duplicate | 1. Duplicate Return Request ID in same account rejected (409)<br>2. Duplicate return creation during concurrent submission rejected<br>3. Whitespace-padded Return Request ID normalized before check<br>4. Case-insensitive duplicate check enforcement<br>5. Cancelled RMA Return Request ID cannot be reused in same account | F21 $\leftrightarrow$ F19, F21 $\leftrightarrow$ F20 | Boundary tests (Duplicates) |
| **F22** | Duplicate Tracking & RMA Detection | M3 | 1. Tracking number entered searches global tracking index<br>2. First use of tracking number passes without warning<br>3. Duplicate tracking detected displays warning modal<br>4. Supervisor override allows duplicate tracking with note<br>5. Audit log records supervisor override decision | 1. Duplicate tracking warning triggered across different accounts<br>2. Duplicate tracking cannot be saved without supervisor note<br>3. Tracking number formatting/whitespace normalized<br>4. Rapid double-paste of tracking handled cleanly<br>5. Voided tracking number handled correctly | F22 $\leftrightarrow$ F20, F22 $\leftrightarrow$ F11 | Boundary tests (Tracking index) |
| **F23** | Inbound PDF/Image Label Secure S3 Upload | M3 | 1. Request pre-signed S3 PUT URL for label upload<br>2. Upload PDF return label to MinIO using pre-signed URL<br>3. Upload PNG/JPEG return label image successfully<br>4. Pre-signed GET URL allows viewing label in app<br>5. GET URL expires after configured TTL (e.g. 15 mins) | 1. Direct unauthenticated GET to S3 bucket rejected (403)<br>2. Upload of disallowed MIME type (e.g. .exe) rejected (400)<br>3. Upload exceeding maximum file size (10MB) rejected (413)<br>4. Expired pre-signed GET URL returns 403 Forbidden<br>5. Corrupted pre-signed signature rejected | F23 $\leftrightarrow$ F02, F23 $\leftrightarrow$ F20 | Scenario 1 (Label upload) |
| **F24** | Carrier Decoupling & Physical Receiving | M3 | 1. Carrier status `DELIVERED` updates RMA status to `DELIVERED_AWAITING_PHYSICAL_RECEIPT`<br>2. Carrier delivery DOES NOT increment inventory balance<br>3. Receiving Operator performs physical scan of package<br>4. Physical confirmation advances status to `RECEIVED`<br>5. Physical confirmation moves units to `QUARANTINE` stock | 1. Physical receiving by unauthorized role rejected (403)<br>2. Receiving without physical scan verification blocked<br>3. Receiving un-shipped RMA blocked (400)<br>4. Carrier webhook/update cannot trigger stock movements<br>5. Physical receipt confirmation logs operator and timestamp | F24 $\leftrightarrow$ F15, F24 $\leftrightarrow$ F25 | Scenario 1, Scenario 2 |
| **F25** | Package Condition & Line Discrepancy Engine | M3 | 1. Record package condition: `INTACT`<br>2. Record package condition: `DAMAGED` with damage photos<br>3. Full receipt: received qty == expected qty<br>4. Over-receipt: received qty > expected qty logs overage<br>5. Discrepancy notes and photos saved to receiving record | 1. Partial receipt: received qty < expected qty logs discrepancy<br>2. Partial receipt leaves remaining line items open<br>3. Zero quantity physical receipt rejected (400)<br>4. Wrong item received flagged as `WRONG_SKU_RECEIVED`<br>5. Package condition `DAMAGED` auto-flags for inspection priority | F25 $\leftrightarrow$ F24, F25 $\leftrightarrow$ F26 | Scenario 1, Scenario 4 |
| **F26** | Multi-Criteria Inspection Checklists | M4 | 1. Inspection queue displays items in `QUARANTINE`<br>2. Verify SKU against physical product label<br>3. Verify IMEI/serial against device screen/chassis<br>4. Assign cosmetic grade (Grade A, B, C, D)<br>5. Record functional test result (Pass / Fail) | 1. Inspection blocked if item not physically received (400)<br>2. Submission without cosmetic grade rejected (400)<br>3. Submission without functional test status rejected (400)<br>4. Mismatched IMEI flags discrepancy alert<br>5. Uploading inspection photo failure handled gracefully | F26 $\leftrightarrow$ F18, F26 $\leftrightarrow$ F27 | All Scenarios (Inspection) |
| **F27** | 9 Category-Specific Inspection Checklists | M4 | 1. LCD Assemblies: digitizer, True Tone, 3D touch, back light<br>2. Batteries: cycle count, health %, swelling check, voltage<br>3. Charging Ports: pin integrity, fast charge, data sync<br>4. Cameras: autofocus, optical zoom, sensor spots, flash<br>5. Speakers/Flex/Back Glass/Small Parts/Devices checklists | 1. Incomplete category checklist submission rejected (400)<br>2. Battery swelling checkbox auto-forces functional FAIL<br>3. LCD dead pixel count > threshold auto-downgrades grade<br>4. Category checklist selection enforces matching product SKU<br>5. Dynamic custom criteria verification | F27 $\leftrightarrow$ F26, F27 $\leftrightarrow$ F28 | Scenario 1, Scenario 2, Scenario 3 |
| **F28** | Split Disposition Matrix (6 Channels) | M4 | 1. Restock channel: routes to `AVAILABLE` stock at bin<br>2. Relist on eBay: routes to `RESERVED_FOR_LISTING`<br>3. Return to Vendor (RTV): routes to vendor RMA workflow<br>4. Repair: generates internal work order<br>5. Scrap: routes to authorized scrap queue | 1. Split distribution across 3 channels (e.g. 5 Restock, 3 RTV, 2 Scrap)<br>2. Channel quantities sum exactly to received quantity<br>3. Negative quantity in any disposition channel rejected (400)<br>4. Non-integer quantity in discrete unit rejected<br>5. Hold channel freezes units with mandatory reason | F28 $\leftrightarrow$ F15, F28 $\leftrightarrow$ F29 | Scenario 1, Scenario 4 |
| **F29** | Conservation of Quantity Constraint | M4 | 1. Disposition sum == received qty passes validation<br>2. Single-channel full disposition ($\sum = Q$) passes<br>3. Multi-line RMA line-by-line conservation enforced<br>4. Zero remainder disposition completes line item<br>5. DB constraint / API validation passes valid distribution | 1. $\sum Q_{disp} > Q_{received}$ strictly rejected (400/422)<br>2. Attempting to approve extra unit throws `QuantityConservationError`<br>3. Under-disposition leaves remainder in quarantine<br>4. Negative channel quantity attempting to game sum rejected<br>5. Floating-point rounding bypass prevented (integer checks) | F29 $\leftrightarrow$ F28, F29 $\leftrightarrow$ F30 | Boundary tests (Quantity limits) |
| **F30** | Inspector Self-Approval Prohibition | M4 | 1. Inspector submits inspection recommendation<br>2. Independent Operations Manager approves disposition<br>3. Approver ID recorded as distinct from Inspector ID<br>4. UI hides approval action from inspector user<br>5. Workflow advances to `APPROVED_FOR_PROCESSING` | 1. Inspector attempting to approve own recommendation fails (409)<br>2. API call with `approverId == inspectorId` returns HTTP 409 SoD error<br>3. Admin override by inspector themselves blocked<br>4. Token impersonation attempt detected and blocked<br>5. Separation of duties violation logged to audit log | F30 $\leftrightarrow$ F10, F30 $\leftrightarrow$ F28 | Scenario 2 (SoD enforcement) |
| **F31** | Designated Authorized Scrap Approver | M4 | 1. Scrap channel disposition submitted to scrap queue<br>2. Authorized Scrap Approver (Super Admin/Ops Mgr) reviews<br>3. Scrap Approver enters mandatory financial write-off reason<br>4. Approved scrap executes stock movement to `SCRAP` state<br>5. Scrap certificate / disposal record generated | 1. Standard inspector/operator approving scrap rejected (403)<br>2. Scrap approval without mandatory reason rejected (400)<br>3. Scrap approval exceeding monetary threshold requires second signoff<br>4. Rescinding scrap approval before physical disposal<br>5. Unauthenticated scrap execution API call blocked | F31 $\leftrightarrow$ F10, F31 $\leftrightarrow$ F28 | Scenario 2 (Scrap approval) |
| **F32** | Double-Selling Prevention on Relist | M4 | 1. Relist disposition assigns stock to `RESERVED_FOR_LISTING`<br>2. Relisted stock excluded from `AVAILABLE` stock balance<br>3. Outbound warehouse orders cannot pick relisted stock<br>4. New eBay Item ID linked to relisted inventory record<br>5. Ledger records state transition `QUARANTINE` $\to$ `RESERVED_FOR_LISTING` | 1. Concurrent outbound shipment attempting to allocate relisted unit fails<br>2. Relist reservation with missing eBay Item ID rejected<br>3. Cancelling relist returns stock to `AVAILABLE` state<br>4. Relisted inventory balance never negative<br>5. Direct SQL query confirms `quantity_available` excludes relisted | F32 $\leftrightarrow$ F15, F32 $\leftrightarrow$ F33 | Scenario 5 (Relist protection) |
| **F33** | Outbound Shipment Order Stock Reservation | M5 | 1. Create shipment order for 5x SKU-A<br>2. Ledger reserves 5 units: `AVAILABLE` $\to$ `RESERVED_FOR_SHIPMENT`<br>3. `inventory_balances.quantity_allocated` increments by 5<br>4. `quantity_available` (`on_hand - allocated`) decrements by 5<br>5. Order status moves to `ALLOCATED` | 1. Order requesting 10 units when only 8 available fails (422)<br>2. Zero quantity order rejected (400)<br>3. Negative quantity order rejected (400)<br>4. Order for unassigned eBay account rejected (403)<br>5. Concurrent orders for last unit: exactly one succeeds | F33 $\leftrightarrow$ F16, F33 $\leftrightarrow$ F34 | Scenario 5 (Shipping reservation) |
| **F34** | Item-by-Item Barcode Wedge Picking | M5 | 1. Picker opens pick list on warehouse mobile/desktop UI<br>2. USB keyboard-wedge barcode scanner scans SKU barcode<br>3. Scanned SKU matched against line item with audio/visual chime<br>4. Scanned serial/IMEI verified against line requirement<br>5. Pick count increments until line item satisfied | 1. Scanning wrong SKU triggers error alarm and rejects pick<br>2. Scanning already picked unit rejected (duplicate pick)<br>3. Scanned barcode with trailing newline handled cleanly<br>4. Barcode wedge scanner rapid keystroke timing (<10ms) parsed<br>5. Manual barcode entry requires supervisor authorization | F34 $\leftrightarrow$ F18, F34 $\leftrightarrow$ F35 | Scenario 5 (Barcode picking) |
| **F35** | Partial Pick Handling & Packing Block | M5 | 1. Partial pick of 3 out of 5 items recorded<br>2. Pick list displays remaining 2 items open<br>3. Partial pick status marked `PARTIALLY_PICKED`<br>4. Packing station UI blocks packing when items missing<br>5. Advance to `PACKED` button strictly disabled | 1. Direct API call to pack partially picked shipment fails (409)<br>2. Packing blocked until 100% of line items verified<br>3. Supervisor override to split shipment creates backorder<br>4. Unpicked items remain in `RESERVED_FOR_SHIPMENT`<br>5. Short-pick exception logged to inventory discrepancy report | F35 $\leftrightarrow$ F34, F35 $\leftrightarrow$ F36 | Boundary tests (Packing block) |
| **F36** | Packing Workflow & Label Attachment | M5 | 1. All items picked -> shipment advances to `PICKED`<br>2. Packer enters box type (Small, Medium, Large, Custom)<br>3. Packer enters package weight in ounces/lbs<br>4. Outbound shipping label PDF uploaded via pre-signed S3<br>5. Shipment status advances to `PACKED` | 1. Zero or negative package weight rejected (400)<br>2. Advance to packed without box type selected rejected (400)<br>3. Uploading non-PDF/image label rejected (400)<br>4. Multi-box shipment records package count > 1<br>5. Packing verification checklist enforced | F36 $\leftrightarrow$ F23, F36 $\leftrightarrow$ F37 | Scenario 5 (Packing flow) |
| **F37** | Idempotent Dispatch Confirmation | M5 | 1. Dispatch confirmation records carrier & tracking number<br>2. Ledger movement deducts stock: `RESERVED_FOR_SHIPMENT` $\to$ `SHIPPED`<br>3. On-hand quantity decrements, allocated decrements<br>4. Shipment status advances to `DISPATCHED`<br>5. Idempotency key `DISPATCH:shipment_id:<UUID>` generated | 1. Re-sending dispatch confirmation returns 200 without second deduction<br>2. Network retry does not decrement stock twice<br>3. Dispatching un-packed shipment rejected (409)<br>4. Missing tracking number rejected (400)<br>5. Idempotent response returns identical dispatch timestamp | F37 $\leftrightarrow$ F15, F37 $\leftrightarrow$ F17 | Scenario 5 (Dispatch deduction) |
| **F38** | Shipment Cancellation Stock Release | M5 | 1. Allocated shipment cancelled before dispatch<br>2. Ledger executes movement: `RESERVED_FOR_SHIPMENT` $\to$ `AVAILABLE`<br>3. `quantity_allocated` decrements, `quantity_available` restores<br>4. Shipment status advances to `CANCELLED`<br>5. Cancellation reason logged to audit trail | 1. Cancelling already `DISPATCHED` shipment strictly blocked (409)<br>2. Cancellation releasing serialized unit restores unit to available<br>3. Repeated cancellation call is idempotent<br>4. Unauthorized user cancelling shipment rejected (403)<br>5. Partial shipment cancellation restores only un-dispatched units | F38 $\leftrightarrow$ F15, F38 $\leftrightarrow$ F33 | Boundary tests (Cancellation) |
| **F39** | External Vendors Directory | M6 | 1. Directory displays external parts vendors<br>2. View vendor RMA policy, contact info, return address<br>3. Link RMA return to vendor record<br>4. View vendor transaction history and credit balances<br>5. Create new vendor record | 1. Duplicate vendor code rejected (UNIQUE constraint)<br>2. Deleting vendor with linked RMAs blocked (409)<br>3. Vendor RMA tracking number validation<br>4. Updating vendor policy versioning<br>5. Vendor search by name or contact email | F39 $\leftrightarrow$ F28, F39 $\leftrightarrow$ F40 | Scenario 4 (Vendor RTV) |
| **F40** | Global Search Across 9 Identifiers | M6 | 1. Search by RMA Number (`RMA-2026-000001`)<br>2. Search by Return Request ID (`RET-12345`)<br>3. Search by Order ID (`ORD-99881`)<br>4. Search by SKU (`IPH-14P-OLED`)<br>5. Search by Tracking Number (`1Z999...`), IMEI, Serial, Shipment | 1. Partial tracking search with 6+ chars returns match (Trigram)<br>2. Special characters in search query sanitized (`'`, `"`, `%`, `_`)<br>3. Non-existent identifier search returns empty set with 0 results<br>4. Case-insensitive search match verification<br>5. Sub-100ms response time on indexed search queries | F40 $\leftrightarrow$ F41, F40 $\leftrightarrow$ F18 | All Scenarios (Search verification) |
| **F41** | Account-Scoped Search Filtering | M6 | 1. Super Admin search returns hits across all accounts<br>2. Operator assigned to Account A only sees Account A hits<br>3. Shared SKU search returns only Account A RMAs for Operator A<br>4. Search hit detail navigation respects RBAC guard<br>5. Search result counts match scoped permissions | 1. Search query for Account B RMA ID by Operator A returns 0 hits<br>2. Cross-account data leak test via Trigram wildcard search<br>3. Account filter parameter tampering rejected server-side<br>4. Unassigned operator search returns zero RMA results<br>5. Location-scoped search for warehouse operators | F41 $\leftrightarrow$ F09, F41 $\leftrightarrow$ F40 | Scenario 5 (Scoped search) |
| **F42** | Real-Time Dashboard & Role Work Queues | M6 | 1. Consolidated management dashboard displays active counts<br>2. eBay Operator queue shows Draft & Awaiting Shipment RMAs<br>3. Receiving queue shows Inbound & Awaiting Physical Receipt<br>4. Inspection queue shows Quarantine items ready for test<br>5. Shipping queue shows Orders ready for Pick/Pack | 1. Dashboard metrics reflect real-time DB changes without caching lag<br>2. Operator work queue respects account assignments<br>3. Empty queue displays clean empty state component<br>4. Role queue access restricted to authorized roles (403)<br>5. Live counter updates via polling/SSE | F42 $\leftrightarrow$ F08, F42 $\leftrightarrow$ F20 | All Scenarios (Work queues) |
| **F43** | In-App Lifecycle Notifications | M6 | 1. RMA receiving triggers notification to inspector queue<br>2. Inspection completion triggers notification to ops manager<br>3. Scrap request triggers notification to scrap approver<br>4. Outbound pick complete triggers notification to packer<br>5. Mark notification as read | 1. Notification respects user role and account scoping<br>2. Bell icon unread badge count updates dynamically<br>3. Clear all notifications executes cleanly<br>4. Offline/inactive user receives unread notifications on next login<br>5. Notification payload sanitization (no XSS in notes) | F43 $\leftrightarrow$ F20, F43 $\leftrightarrow$ F31 | Scenario 2, Scenario 3 |
| **F44** | 19 Operational Reports (R1 to R19) | M6 | 1. R1: RMA Summary Report (date filter, account filter)<br>2. R2: Physical Receiving Discrepancy Report<br>3. R3: Multi-Criteria Inspection & Defect Analysis<br>4. R4: Split Disposition Breakdown Report<br>5. R5: Scrap & Write-Off Authorization Audit | 1. All 19 reports support date range filtering<br>2. CSV export streams valid CSV with correct headers<br>3. XLSX export generates valid multi-cell workbook<br>4. Print layout applies `@media print` CSS cleanly<br>5. Account-scoped operator export excludes unassigned account data | F44 $\leftrightarrow$ F09, F44 $\leftrightarrow$ F15 | Reporting validation |
| **F45** | E2E Integration & Dual-Track Verification | M7 | 1. 100% pass rate across all Tier 1 test suites<br>2. 100% pass rate across all Tier 2 boundary test suites<br>3. 100% pass rate across all Tier 3 pairwise integration suites<br>4. 100% pass rate across all Tier 4 operational scenarios<br>5. Zero test regressions during continuous integration | 1. Parallel execution across 4 workers without state pollution<br>2. Retries disabled in strict CI mode (`retries: 0`)<br>3. Database connection pool under test load resilience<br>4. Test run generates comprehensive HTML/JUnit reports<br>5. Tier 5 adversarial challenge verification passes | All Features | Full Platform Acceptance |

---

## 5. Coverage Thresholds & Quality Gates

### 5.1 Test Case Count Requirements

To guarantee exhaustive verification, the platform enforces hard quantitative test thresholds before `TEST_READY.md` publication and final acceptance:

| Tier | Description | Minimum Requirement | Projected Test Cases |
|---|---|---|---|
| **Tier 1** | Feature Coverage (Equivalence Classes & Happy Path) | $\ge 5$ test cases per feature (F01–F45) | $45 \times 5 = 225$ tests |
| **Tier 2** | Boundaries, Security Limits & Concurrency | $\ge 5$ test cases per feature (F01–F45) | $45 \times 5 = 225$ tests |
| **Tier 3** | Cross-Feature Pairwise Workflow Combinations | $\ge 30$ cross-module interaction flows | $30$ integration tests |
| **Tier 4** | Real-World End-to-End Operational Scenarios | $\ge 5$ comprehensive operational scenarios | $5$ multi-step scenarios |
| **Total** | **Comprehensive E2E Test Suite** | **Exhaustive Enterprise Coverage** | **$\ge 485$ Test Cases** |

### 5.2 Pass Rate & Flakiness Thresholds
- **Pass Rate**: Strict **100% pass rate**. Zero skipped tests permitted in milestone acceptance.
- **Flakiness**: Zero tolerance for flaky tests. Any test that fails intermittently must be isolated and repaired at the fixture/synchronization level (e.g. using Playwright web-first assertions `await expect(locator).toBeVisible()`).
- **Timing SLA**:
  - Individual API assertions: $< 200\text{ ms}$.
  - Full Tier 4 operational scenario: $< 30\text{ s}$.
  - Entire suite execution: $< 5\text{ minutes}$ across 4 parallel workers.
