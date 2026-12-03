# Production Deployment Guide: eBay RMA & Warehouse System

Production deployment topology, container orchestration, TLS reverse proxy, migrations, backup and restore, and health checks.

---

## 1. Production Topology

The repository includes a Docker Compose stack with a private bridge network and an S3-compatible RustFS object store:

```
                            INTERNET
                               │
               [Port 80 / 443]
                               │
                               ▼
               ┌───────────────────────────────┐
               │         Caddy Proxy           │  (Automated Let's Encrypt TLS)
               │    (Security Headers, Gzip)   │
               └───────────────┬───────────────┘
                               │ internal_net
                               ▼
               ┌───────────────────────────────┐
               │    Next.js Web Application    │  (Standalone Node.js Server)
               │    Port 3000 (Internal)       │
               └───────┬───────┬───────┬───────┘
                       │       │       │ internal_net
         ┌─────────────┘       │       └─────────────┐
         ▼                     ▼                     ▼
┌──────────────────┐  ┌──────────────────┐  ┌────────────────────────────┐
│  PostgreSQL 18   │  │     Redis 7      │  │       RustFS S3            │
│  Relational DB   │  │  Session Cache   │  │  Private signed objects    │
│   db:5432        │  │   redis:6379     │  │ rustfs:9000 / storage host │
└──────────────────┘  └──────────────────┘  └────────────────────────────┘
```

The optional Caddy `edge` profile binds to public host ports (`80` and `443`) for standalone deployments. PostgreSQL and Redis are private on the Compose network. The RustFS console is disabled. RustFS signed URLs use `S3_PUBLIC_DOMAIN`; the proxy routes browser `GET`/`PUT`/`HEAD` requests there and handles preflight requests only for `APP_DOMAIN`.

> **KVM4 shared-host safety:** use `docker/docker-compose.kvm4.yml` with a unique `COMPOSE_PROJECT_NAME`. It publishes only the web and S3 listeners on `127.0.0.1:23012` and `127.0.0.1:23013`, leaving public ports `80` and `443` to the existing host Nginx. PostgreSQL and Redis have no host port bindings. Do not use the Caddy `edge` profile on KVM4.

> **Storage durability:** RustFS is pinned to `1.0.5` and uses the app's S3 SigV4 path-style client. This KVM4 topology is a single-host, single-disk storage deployment with no failover. The production workflow keeps one verified encrypted backup set of PostgreSQL and RustFS data on this server; it does not provide off-host disaster recovery.

---

## 2. Prerequisites

- **Host Operating System**: Linux (Ubuntu 22.04 LTS or 24.04 LTS recommended)
- **Docker Engine**: `v24.0+`
- **Docker Compose**: `v2.20+`
- **Domain Name**: Registered DNS pointing to the host's public IPv4 (for example, `your-domain.example`)
- **Storage DNS Name**: A separate hostname, `S3_PUBLIC_DOMAIN`, pointing to the same host for browser uploads and private file views
- **Port Availability**: `80` (HTTP challenge) and `443` (HTTPS) open in firewall / security groups

---

## 3. Production Environment Configuration

1. In the repository root, create your production `.env` file from `.env.example`:
   ```bash
   cp .env.example .env
   ```

2. Configure all production parameters:
   ```ini
   # Set the variables listed in .env.example for the deployment environment.
   # Use unique generated secrets and credentials from a secret manager.
   # Set a deployment-unique COMPOSE_PROJECT_NAME.
   # APP_DOMAIN and S3_PUBLIC_DOMAIN need DNS records to this host.
   # DATABASE_URL_DOCKER, REDIS_URL_DOCKER, and S3_ENDPOINT_DOCKER use Docker
   # service names. Browser-facing S3 URLs use https://S3_PUBLIC_DOMAIN.
   ```

---

## 4. Deployment Execution

### Step 1: Select the Compose configuration

Run the commands below from the repository root. For a standalone deployment with Caddy, define:

```bash
rma_compose() {
  docker compose --env-file .env -f docker/docker-compose.yml --profile edge "$@"
}
```

On KVM4, use the host Nginx proxy and Compose override:

```bash
rma_compose() {
  docker compose --env-file .env -f docker/docker-compose.yml -f docker/docker-compose.kvm4.yml "$@"
}
```

### Step 2: Start the backing services and build the app

```bash
rma_compose up -d --wait db redis rustfs
rma_compose build web
```

### Step 3: Run migrations from the built image

Run the migration script in a one-off container using the new image and the stack's database configuration.

```bash
rma_compose run --rm --no-deps web node scripts/migrate.mjs
```

### Step 4: Bootstrap the first administrator

On a new installation, export `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_NAME` in the shell. Create a temporary password file readable by the container's app user (UID 1001) and mount it for this one command.

```bash
rma_compose run --rm --no-deps \
  -v "$PWD/.bootstrap-admin-password:/run/secrets/bootstrap-admin-password:ro" \
  -e BOOTSTRAP_ADMIN_EMAIL -e BOOTSTRAP_ADMIN_NAME \
  -e BOOTSTRAP_ADMIN_PASSWORD_FILE=/run/secrets/bootstrap-admin-password \
  web node scripts/bootstrap-admin.mjs
```

The script runs only when the users table is empty. Remove the temporary password file after setup.

### Step 5: Start the application and verify it

```bash
rma_compose up -d --wait
rma_compose ps
```

Check the public health endpoint, then sign in. For a new administrator, finish two-factor enrollment.

---

## 5. Health Check & Monitoring

The Next.js application exposes a health check endpoint at `/api/health`.

### Checking Health via CLI:
```bash
curl -fsS https://your-domain.example/api/health
```

### Expected Response:
```json
{
  "status": "ok",
  "timestamp": "2026-11-14T21:40:00.000Z",
  "uptime": 42.5,
  "services": {
    "database": "healthy",
    "redis": "healthy"
  }
}
```

The Docker Compose configuration queries `/api/health` every 10 seconds:
```yaml
healthcheck:
  test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3000/api/health"]
  interval: 10s
  timeout: 5s
  retries: 5
  start_period: 25s
```

---

## 6. Backup & Disaster Recovery

### One Verified Production Backup

Every production deployment first creates an encrypted PostgreSQL and RustFS backup set in `/opt/ebay-management/backups`. It verifies checksums, restores the database into a unique isolated test database, and decrypts and inspects the RustFS archive. Only after both checks pass does it remove older eBay Management backup sets. The deployment is blocked if backup creation or verification fails. The last verified set remains on the server after deployment, so the directory contains exactly one set.

The backup encryption key is stored in the private `/opt/ebay-management/backup.env` file, outside release directories and app containers. The deploy workflow sources it only for the backup and restore-verification process. Keep this file mode `600` and do not rotate the key while a backup encrypted with it is retained. For manual operation, source this file, set `BACKUP_DIR`, `COMPOSE_OVERRIDE_FILE`, and a unique `TEST_DB`, then run:

```bash
cd /opt/ebay-management/current
set -a
source /opt/ebay-management/backup.env
set +a
export COMPOSE_OVERRIDE_FILE=/opt/ebay-management/current/docker/docker-compose.kvm4.yml
export TEST_DB=ebay_backup_test_manual_1
./docker/scripts/prepare-deployment-backup.sh
```

### Disaster Recovery & Restoration Verification
The deployment backup wrapper calls the restore verifier (`docker/scripts/restore-test.sh`) before rotating older sets. To recheck the retained backup manually, choose a new lowercase test database name that includes `test` and run:
```bash
cd /opt/ebay-management/current
set -a
source /opt/ebay-management/backup.env
set +a
export COMPOSE_OVERRIDE_FILE=/opt/ebay-management/current/docker/docker-compose.kvm4.yml
export TEST_DB=ebay_backup_test_manual_2
./docker/scripts/restore-test.sh
```
Choose a new `TEST_DB` value for each manual run. The verifier restores only into that isolated test database, checks inventory and audit invariants, verifies the matching RustFS archive, and drops only the database it created. If `TEST_DB` already exists, it stops without changing it.

---

## 7. Updates & Rollbacks

### GitHub release flow

GitHub Actions runs on pushes to `main` and pull requests targeting `main`. Push changes directly to `main`; CI runs typecheck, lint, unit and integration tests, adversarial tests, Playwright browser tests, the production build, Docker image verification, and CodeQL. Dependency review runs for pull requests.

- `Typecheck, Lint, Unit Tests & Build`
- `Integration Tests (PostgreSQL 18 + Redis 7)`
- `End-to-End Tests (Playwright Chromium)`
- `Docker Image Build Verification`
- `Review dependency changes`
- `CodeQL Analysis`

`main` is the only maintained branch. Branch protection enforces linear history and blocks force pushes and branch deletion. CI checks every commit subject in the pushed history, then runs typecheck, lint, unit and integration tests, adversarial tests, Playwright browser tests, the production build, and Docker image verification. CodeQL runs independently on the same push.

Each push to `main` starts **Deploy to KVM4** automatically. It waits for both CI and CodeQL to pass for the exact commit, downloads the Docker image CI built, and verifies its checksum and release metadata. Before applying migrations or changing the running container, it creates and restore-verifies one encrypted database-and-RustFS backup set; only then does it prune older eBay Management backup sets. If backup verification fails, deployment stops and the previous verified backup remains. After deployment, the new app must pass `/api/health` and the exact `/api/version` check. The one verified backup set remains until a later deployment replaces it. The server never rebuilds the image. `workflow_dispatch` remains available on `main` to retry a verified deployment.

Before changing the running container, the workflow applies database migrations, then verifies `/api/health` and the exact `/api/version`, updates the Compose-compatible `ebay-management-app:<version>` tag, and requires an explicit remote completion marker. A failed deployment attempts to restore the previous container and release link. Only after the healthy release is tagged does cleanup verify the active release, image, API version, health endpoint, and named data volumes; it then removes stale application release directories and app images. A separate CI guard requires the verified backup step to precede deployment and checks remote script delivery. Cleanup never prunes Docker volumes: PostgreSQL, Redis, and RustFS data stay in their named volumes. Application rollback does not reverse database migrations, so migrations must remain compatible with the previous application version.

Create a GitHub Actions environment named `production` and restrict deployments to the `main` branch. Add these environment secrets:

| Secret | Value |
| --- | --- |
| `KVM4_HOST` | KVM4 hostname or IP address |
| `KVM4_USER` | SSH deploy user with access to the Docker socket and `/opt/ebay-management` |
| `KVM4_SSH_KEY` | Private key for a dedicated deploy key installed for that server user |
| `KVM4_KNOWN_HOSTS` | Pinned SSH host key line(s) for KVM4 |

The server must already have `/opt/ebay-management/current/.env` containing application credentials and `/opt/ebay-management/backup.env` containing `BACKUP_ENCRYPTION_KEY`, plus the `ebay-management_internal_net` Docker network. Keep both files private; GitHub environment secrets hold only the SSH deployment credentials. Do not add secrets to the repository.

### Versioning for Every Deployment

For every shipped application update, increment the semantic version in `package.json`, add a dated release entry to `docs/CHANGELOG.md`, and use the same version in the KVM4 image tag. The Settings page displays the `package.json` version; verify it after deployment.

### Updating to a New Version

For KVM4, use the GitHub Actions deployment above. The Compose procedure below is for standalone deployments or recovery when Actions is unavailable. Review migration compatibility with the running app before applying migrations. If a migration requires exclusive use of the database, plan a maintenance window.

```bash
rma_compose build web &&
  rma_compose run --rm --no-deps web node scripts/migrate.mjs &&
  rma_compose up -d --wait --no-deps web
```

Verify public health, sign-in and affected workflows, and the application version in **Settings**.

### Rollback Procedure

During deployment, the workflow keeps the previous release directory and image available until the new version passes verification. Final cleanup removes stale application files after the immutable GitHub release is created. To roll back after cleanup, redeploy the previous source through the verified GitHub workflow; migrations are not reversed. The Compose-compatible `ebay-management-app:<version>` tag tracks the last health-verified image.

If the web service uses an unversioned image tag, save the running image under a separate tag before building. During rollback, restore that saved image to the configured tag before restarting the web service.

```bash
rma_compose up -d --wait --no-deps web
```

A web rollback leaves applied migrations and live writes in PostgreSQL. Verify that the previous app supports the migrated schema and data before restarting it. If the database also needs recovery, account for writes made after the restore point.
