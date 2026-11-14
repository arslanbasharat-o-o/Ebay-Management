# eBay RMA System

Web application for managing eBay returns and warehouse work.

## Operations

- Track returns across seller accounts and the RMA lifecycle.
- Receive packages, record quantities and condition, and close receiving.
- Inspect items, record identity checks and condition, attach photos, and recommend disposition.
- Approve disposition with role checks and separation of duties.
- Record inventory movements and manage picking, packing, labels, and dispatch.
- Protect accounts with TOTP sign-in, role-based access, and audit logging.

## Stack

- Next.js 15, React 19, TypeScript
- PostgreSQL with Drizzle ORM
- Redis
- S3-compatible storage (MinIO or AWS S3)
- Better Auth, Argon2id, TOTP

## Local setup

Requirements: Node.js 22+, pnpm 10+, PostgreSQL 18+, Redis 7+, and S3-compatible storage.

```bash
pnpm install
cp .env.example .env
```

Set the required application and storage values in `.env`, then run:

```bash
pnpm db:migrate
pnpm db:bootstrap-admin
pnpm dev
```

Build and run the production server with `pnpm build` and `pnpm start`.

## End-to-end configuration

Use an isolated test database and Redis instance. Provision the test users and required account/location assignments in that database, then set `E2E_BASE_URL`, `TEST_DATABASE_URL`, `TEST_REDIS_URL`, `TEST_BETTER_AUTH_SECRET`, and `E2E_TEST_USERS_JSON` in `.env.test`. The Playwright setup uses these test-only values even when application variables are present in the shell.

`pnpm db:verify-sequences` runs the RMA sequence stress checks against `TEST_DATABASE_URL`.
