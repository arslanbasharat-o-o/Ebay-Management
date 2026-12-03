# Environment Variables & Configuration: eBay RMA System

Reference for the environment variables used in development, testing, staging, and production.

---

## 1. Configuration Overview

Configuration is read by the service that needs it. Required application values use `getRequiredEnv()` and fail with a descriptive missing-variable error when that service initializes. Docker Compose also validates variables marked with its required-value syntax. `.env.example` is the variable-name reference.

```
                    ┌───────────────────────────────┐
                    │       Runtime Startup         │
                    └──────────────┬────────────────┘
                                   │
                                   ▼
                    ┌───────────────────────────────┐
                    │      getRequiredEnv(name)     │
                    │   Validates Non-Empty String  │
                    └──────────────┬────────────────┘
                                   │
                     ┌─────────────┴─────────────┐
                     │                           │
              [Value Present]              [Value Missing]
                     ▼                           ▼
            Application Boots           Throws Error & Halts
```

Never commit `.env` or `.env.local` to version control. The `.gitignore` file enforces this rule.

---

## 2. Core Application Variables

| Variable | Description | Required | Example / Default |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Application runtime environment | Set by the runtime | `production` in Docker |
| `NEXT_PUBLIC_APP_URL` | Canonical public URL of the web application | Yes | Deployment URL |

---

## 3. Database & Cache Variables

| Variable | Description | Required | Example / Default |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string including credentials, port, and database name | Yes | Set from the target environment |
| `REDIS_URL` | Redis connection string with password and database index | Yes | Set from the target environment |

---

## 4. Authentication & Security Variables

| Variable | Description | Required | Example / Default |
| :--- | :--- | :--- | :--- |
| `BETTER_AUTH_SECRET` | Secret key used by Better Auth | Yes | Generate a unique secret per environment |
| `BETTER_AUTH_URL` | Base URL used by Better Auth | Yes | Application URL for the target environment |

---

## 5. Object Storage (S3 / RustFS) Variables

The system uses private S3 storage for RMA return shipping labels and inspection defect photos.

| Variable | Description | Required | Example / Default |
| :--- | :--- | :--- | :--- |
| `S3_ENDPOINT` | HTTP(S) endpoint URL for S3 or RustFS service | Yes | `http://rustfs:9000` or `https://s3.us-east-1.amazonaws.com` |
| `S3_PUBLIC_ENDPOINT` | Browser-reachable endpoint used to sign uploads and image/download URLs; defaults to `S3_ENDPOINT` outside Compose | Required for browser uploads when the server endpoint is private | `http://localhost:9000` locally; Compose derives `https://S3_PUBLIC_DOMAIN` |
| `S3_ACCESS_KEY` | S3 access key for the application | Yes | Set from the target environment |
| `S3_SECRET_KEY` | S3 secret key for the application | Yes | Set from the target environment |
| `S3_BUCKET` | Default fallback S3 bucket name | Yes | Set from the target environment |
| `S3_BUCKET_LABELS` | Dedicated S3 bucket for outbound/inbound PDF shipping labels | No | Defaults to `S3_BUCKET` |
| `S3_BUCKET_PHOTOS` | Dedicated S3 bucket for high-resolution inspection defect photos | No | Defaults to `S3_BUCKET` |
| `S3_REGION` | AWS region code | Yes | `us-east-1` |
| `S3_FORCE_PATH_STYLE` | Force path-style addressing (`true` for RustFS, `false` for AWS S3) | No | `true` |

---

## 6. One-Time Administrator Bootstrap Variables

Used exclusively by `scripts/bootstrap-admin.mjs` to provision the initial Admin user.

| Variable | Description | Required | Example / Default |
| :--- | :--- | :--- | :--- |
| `BOOTSTRAP_ADMIN_EMAIL` | Email address for the initial Admin account | No | Set for initial provisioning |
| `BOOTSTRAP_ADMIN_NAME` | Display name for the initial Admin account | No | Set for initial provisioning |
| `BOOTSTRAP_ADMIN_PASSWORD` | Initial Admin password | No | Supply through a secret manager |
| `BOOTSTRAP_ADMIN_PASSWORD_FILE` | Path to a mounted one-time password file; cannot be combined with `BOOTSTRAP_ADMIN_PASSWORD` | No | Supply through a private mounted secret |

> [!NOTE]
> Remove or clear bootstrap variables from `.env` once the Admin account is provisioned.

---

## 7. Docker Compose Stack Variables

Used exclusively inside `docker/docker-compose.yml` to configure internal container networking:

| Variable | Description | Required for Docker |
| :--- | :--- | :--- |
| `COMPOSE_PROJECT_NAME` | Unique Compose project name; use a different value for every deployment on a shared host | Yes |
| `COMPOSE_OVERRIDE_FILE` | Optional Compose override file used by backup and restore scripts | No |
| `APP_DOMAIN` | Domain name passed to Caddy for automatic HTTPS certificates | Yes |
| `S3_PUBLIC_DOMAIN` | Dedicated DNS name routed by Caddy or the host proxy to the RustFS S3 API | Yes |
| `ACME_EMAIL` | Contact email for Let's Encrypt SSL/TLS renewal notices | Yes |
| `POSTGRES_USER` | Database superuser created inside PostgreSQL container | Yes |
| `POSTGRES_PASSWORD` | Database superuser password inside PostgreSQL container | Yes |
| `POSTGRES_DB` | Initial database name inside PostgreSQL container | Yes |
| `REDIS_PASSWORD` | Password required by Redis server (`--requirepass`) | Yes |
| `RUSTFS_ACCESS_KEY` | RustFS root access key for this app's storage service | Yes |
| `RUSTFS_SECRET_KEY` | RustFS root secret key | Yes |
| `DATABASE_URL_DOCKER` | Internal connection string using Docker DNS (`@db:5432`) | Yes |
| `REDIS_URL_DOCKER` | Internal connection string using Docker DNS (`@redis:6379/0`) | Yes |
| `S3_ENDPOINT_DOCKER` | Internal RustFS endpoint using Docker DNS (`http://rustfs:9000`) | Yes |

---

## 8. Backup & Disaster Recovery Variables

Used by `docker/scripts/backup.sh`, `docker/scripts/prepare-deployment-backup.sh`, and `docker/scripts/restore-test.sh`:

| Variable | Description | Required |
| :--- | :--- | :--- |
| `BACKUP_DIR` | Directory on host where the encrypted PostgreSQL and RustFS backup set is saved | Yes |
| `BACKUP_ENCRYPTION_KEY` | AES-256-CBC master encryption pass-phrase | Yes |
| `TEST_DB` | New, lowercase, isolated database name for restore verification; must include `test`, differ from production, and not already exist | Required by `prepare-deployment-backup.sh` and `restore-test.sh` |

Production deployments read `BACKUP_ENCRYPTION_KEY` from `/opt/ebay-management/backup.env`, stored outside app releases with mode `600`. The key is loaded only for backup and restore verification, not into the web or migration containers. One restore-verified backup set remains after older eBay Management backups are pruned.

---

## 9. Isolated Test Environment Variables (`.env.test`)

Tests executed via `pnpm test` or `pnpm test:e2e` load `.env.test`. The test database name must include `test`, and the Redis index must differ from the application configuration. Test configuration checks both targets before running. Test runs must never connect to live operational databases.

| Variable | Description |
| :--- | :--- |
| `TEST_DATABASE_URL` | Dedicated PostgreSQL test database; its database name must contain `test` and differ from `DATABASE_URL` |
| `TEST_REDIS_URL` | Dedicated Redis database index or server; its endpoint and index must differ from `REDIS_URL` |
| `TEST_BETTER_AUTH_SECRET` | 32+ byte secret key used during test runs |
| `TEST_BETTER_AUTH_URL` | Local base URL used by Better Auth in Vitest |
| `E2E_BASE_URL` | Base HTTP URL where Next.js is running during Playwright tests |
| `E2E_PORT` | Port for the isolated Playwright application server |
| `E2E_TEST_USERS_JSON` | Seed user credentials matrix used for multi-role browser testing |
