# eBay RMA & Warehouse Management System

An operations web application for multi-account eBay sellers and warehouse electronics teams handling returns, inspections, inventory, and shipping.

---

## Operations & Capabilities

- **RMA Lifecycle Management**: Monotonic sequential numbering (`RMA-YYYY-NNNNNN`), SHA-256 duplicate return fingerprinting, and strict 12-state finite state machine.
- **Physical Dock Receiving**: Package condition grading, carrier tracking capture, line-level quantity discrepancy categorization (`NONE`, `SHORT`, `OVER`), and serial number intake.
- **Item Inspection & Grading**: Technical inspection station checklists, cosmetic grading, functional diagnostics, and private S3 defect photo tracking (`DEFECT_PHOTO`).
- **Multi-Channel Split Disposition**: Allocation across 6 destination channels (`RESTOCK`, `RELIST`, `VENDOR_RETURN`, `REPAIR`, `SCRAP`, `HOLD`) with strict conservation of quantity validation.
- **Separation of Duties (SoD)**: Enforces inspector self-approval rejection, proposal requester self-approval blocking, and dedicated manager sign-off for scrap write-offs.
- **Double-Entry Inventory Ledger**: 13 transactional movement types maintaining balanced inventory across 9 immutable states with row-level locks and idempotency keys.
- **Outbound Shipping & Fulfillment**: 4-phase fulfillment pipeline (`SHIP-YYYY-NNNNNN`) with bin-level picking, packing dimensions/weight capture, and carrier dispatch.
- **Role-Based Access Control (RBAC)**: Five simple roles with centrally enforced, per-user permission grants and restrictions, Argon2id password hashing, and RFC 6238 TOTP two-factor authentication.
- **Multi-Tenant Account & Location Scoping**: Strict boundary enforcement isolating operators to assigned eBay seller accounts and warehouse facilities.
- **Operational Reporting & Exports**: 19 discrete warehouse reports with date range and account filters, with streaming exports to CSV and Excel (XLSX).
- **Tamper-Proof Audit Logging**: Immutable PostgreSQL engine triggers preventing updates or deletions of audit trail rows.

---

## Technology Stack

- **Frontend & Server Framework**: Next.js 15 (App Router), React 19, TypeScript
- **Database**: PostgreSQL 18 with Drizzle ORM (`drizzle-orm`, `drizzle-kit`)
- **Caching & Locking**: Redis 7 (`ioredis`)
- **Object Storage**: S3-compatible private storage (RustFS / AWS S3 via `@aws-sdk/client-s3`)
- **Authentication & Security**: Better Auth, Argon2id, RFC 6238 TOTP (`otplib`, `qrcode`)
- **Reverse Proxy & TLS**: Caddy 2 with automated Let's Encrypt SSL/TLS certificates
- **Testing**: Vitest 4, Playwright, Testing Library

---

## Quick Start (Local Development)

### Prerequisites
- Node.js `v22.0.0+` (verified with `v24.x`)
- `pnpm` `v12.18.x`
- PostgreSQL `v16+` (or Docker)
- Redis `v7+` (or Docker)
- RustFS or AWS S3

### Installation & Initialization
```bash
# 1. Clone repository & install dependencies
pnpm install

# 2. Copy and configure local environment
cp .env.example .env

# 3. Apply database migrations
pnpm db:migrate

# 4. Bootstrap the Admin account
pnpm db:bootstrap-admin

# 5. Start development server
pnpm dev
```
Open [http://localhost:3000](http://localhost:3000) to access the application.

---

## Production Deployment

The application is containerized with Docker Compose including automated Caddy reverse proxy TLS:

```bash
docker compose --env-file .env -f docker/docker-compose.yml up -d --build
docker compose --env-file .env -f docker/docker-compose.yml exec -T web node scripts/migrate.mjs
docker compose --env-file .env -f docker/docker-compose.yml --profile maintenance run --rm bootstrap-admin
```

Set the one-time bootstrap variables in `.env` before the last command, then remove them after the administrator is created.

For complete infrastructure, monitoring, backup encryption, and rollback procedures, see [Deployment](docs/DEPLOYMENT.md).

---

## Complete Project Documentation

For deep technical details, architecture specifications, API references, and database schemas:

- [User guide](docs/USER-GUIDE.md) — Staff workflow for intake, check-in, item checks, next steps, and outbound shipping.
- [Architecture](docs/ARCHITECTURE.md) — Application modules and state contracts.
- [Development](docs/DEVELOPMENT.md) — Local workflows, scripts, testing, and UI standards.
- [Deployment](docs/DEPLOYMENT.md) — Docker Compose, TLS, health checks, and backup/restore.
- [Environment](docs/ENVIRONMENT.md) — Environment variable reference.
- [API](docs/API.md) — API endpoints and request/response formats.
- [Database](docs/DATABASE.md) — Schema groups and migration workflow.
- [Changelog](docs/CHANGELOG.md) — Version history and release notes.
