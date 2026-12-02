# Ebay Management

[![CI](https://github.com/arslanbasharat-o-o/Ebay-Management/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/arslanbasharat-o-o/Ebay-Management/actions/workflows/ci.yml)
[![CodeQL](https://github.com/arslanbasharat-o-o/Ebay-Management/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/arslanbasharat-o-o/Ebay-Management/actions/workflows/codeql.yml)

An operations web application for multi-account eBay sellers and warehouse electronics teams handling returns, inspections, inventory, and shipping.

---

## Operations & Capabilities

- **RMA Lifecycle Management**: Monotonic sequential numbering (`RMA-YYYY-NNNNNN`), SHA-256 duplicate return fingerprinting, and strict 12-state finite state machine.
- **Physical Dock Receiving**: Package condition grading, carrier tracking capture, line-level quantity discrepancy categorization (`NONE`, `SHORT`, `OVER`), and serial number intake.
- **Item Inspection & Grading**: Technical inspection station checklists, cosmetic grading, functional diagnostics, and private S3 defect photo tracking (`DEFECT_PHOTO`).
- **Split Disposition**: Allocate received quantities to restock, relist, repair, scrap, or hold. Existing supplier returns remain in history.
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

### Local demo data

```bash
pnpm db:seed-clean      # one clean return
pnpm db:seed-scenarios  # one return for each Receive & check step
```

`db:seed-scenarios` adds six returns covering inbound check-in, partial and full check-in, item checks, and the legacy check-in review. It can be run repeatedly.

---

## Production Deployment

The Docker Compose stack can run behind its included Caddy proxy or KVM4's host Nginx. Follow the [deployment guide](docs/DEPLOYMENT.md) to build the image, migrate the database, and verify the release.

---

## Complete Project Documentation

For deep technical details, architecture specifications, API references, and database schemas:

- [User guide](docs/USER-GUIDE.md) — Staff workflow for intake, check-in, item checks, processing, and outbound shipping.
- [Architecture](docs/ARCHITECTURE.md) — Application modules and state contracts.
- [Development](docs/DEVELOPMENT.md) — Local workflows, scripts, testing, and UI standards.
- [Deployment](docs/DEPLOYMENT.md) — Docker Compose, TLS, health checks, and backup/restore.
- [Environment](docs/ENVIRONMENT.md) — Environment variable reference.
- [API](docs/API.md) — API endpoints and request/response formats.
- [Database](docs/DATABASE.md) — Schema groups and migration workflow.
- [Tracking](docs/tracking.md) — 17TRACK configuration and warehouse workflow.
- [Changelog](docs/CHANGELOG.md) — Version history and release notes.
