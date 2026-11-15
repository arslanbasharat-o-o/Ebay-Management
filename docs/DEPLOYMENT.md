# Production Deployment Guide: eBay RMA & Warehouse System

This document outlines the production deployment topology, container orchestration, SSL/TLS reverse proxy setup, database migration process, backup/restore strategy, and health check monitoring.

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

> **Storage durability:** RustFS is pinned to `1.0.5` and uses the app's S3 SigV4 path-style client. This KVM4 topology is a single-host, single-disk storage deployment; it has no disk or host failover. Keep encrypted backups and maintain a separate off-host copy for disaster recovery.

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

### Step 1: Build and Launch Containers
```bash
docker compose --env-file .env -f docker/docker-compose.yml --profile edge up -d --build
```

On KVM4, use the host Nginx proxy instead of Caddy:
```bash
docker compose --env-file .env -f docker/docker-compose.yml -f docker/docker-compose.kvm4.yml up -d --build
```

### Step 2: Verify Service Health
Monitor container startup until all services report `healthy`:
```bash
docker compose --env-file .env -f docker/docker-compose.yml ps
```

### Step 3: Run Database Migrations
Execute Drizzle database migrations against the production PostgreSQL container:
```bash
docker compose --env-file .env -f docker/docker-compose.yml exec -T web node scripts/migrate.mjs
```

### Step 4: Bootstrap the Admin Account
Set `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_NAME` for the initial setup. Mount a mode-600 password file only for the one-off maintenance container, then remove it immediately:
```bash
docker compose --env-file .env -f docker/docker-compose.yml --profile maintenance run --rm \
  -v "$PWD/.bootstrap-admin-password:/run/secrets/bootstrap-admin-password:ro" \
  -e BOOTSTRAP_ADMIN_PASSWORD_FILE=/run/secrets/bootstrap-admin-password \
  bootstrap-admin
```
The script runs only when the users table is empty. Do not place the password in `.env`; remove the one-time password file after setup. Log in and enroll Two-Factor Authentication (TOTP).

---

## 5. Health Check & Monitoring

The Next.js application exposes a health check endpoint at `/api/health`.

### Checking Health via CLI:
```bash
curl -I https://your-domain.example/api/health
```

### Expected Response:
```json
{
  "status": "healthy",
  "database": "connected",
  "redis": "connected",
  "timestamp": "2026-11-14T21:40:00.000Z"
}
```

The Docker Compose configuration queries `/api/health` every 10 seconds:
```yaml
healthcheck:
  test: ["CMD", "wget", "-qO-", "http://localhost:3000/api/health"]
  interval: 10s
  timeout: 5s
  retries: 5
  start_period: 25s
```

---

## 6. Backup & Disaster Recovery

### Automated Encrypted Backups
The backup script (`docker/scripts/backup.sh`) archives the PostgreSQL database and RustFS object data, encrypts both archives with OpenSSL AES-256-CBC, and writes SHA-256 checksums. Set `COMPOSE_OVERRIDE_FILE` in `.env` when using the KVM4 Compose override so backup and restore commands target the same stack:

```bash
# Execute manual backup
./docker/scripts/backup.sh
```

### Automated Backup Schedule (Cron)
Add the backup job to the host's crontab (`crontab -e`):
```cron
# Run daily encrypted database and object-store backups at 02:00 UTC
0 2 * * * /path/to/docker/scripts/backup.sh >> /var/log/rma-backup.log 2>&1
```

### Disaster Recovery & Restoration Verification
Verify backup restoration using the automated restore test harness (`docker/scripts/restore-test.sh`):
```bash
./docker/scripts/restore-test.sh
```
Set `BACKUP_DIR`, `BACKUP_ENCRYPTION_KEY`, and a new, lowercase test-only `TEST_DB` name in the root `.env` first. The script selects the latest backup in `BACKUP_DIR`, restores it to the isolated test database, checks inventory and audit invariants, and drops only the database it created. If `TEST_DB` already exists, the script stops without changing it.

---

## 7. Updates & Rollbacks

The repository does not currently contain a CI/CD workflow. Run the local verification commands before preparing a release; select and configure a CI provider and its protected secrets before enabling automated releases. No automatic production push is configured.

### Versioning for Every Deployment

For every shipped application update, increment the semantic version in `package.json`, add a dated release entry to `docs/CHANGELOG.md`, and use the same version in the KVM4 image tag. The Settings page displays the `package.json` version; verify it after deployment.

### Updating to a New Version
```bash
git pull origin main

# Build new container image
docker compose --env-file .env -f docker/docker-compose.yml build web

# Re-run database migrations if schema changed
docker compose --env-file .env -f docker/docker-compose.yml exec -T web node scripts/migrate.mjs

# Replace the application container
docker compose --env-file .env -f docker/docker-compose.yml up -d --no-deps web
```

### Rollback Procedure
If a release causes operational regression:
```bash
# 1. Check out the previous stable git commit
git checkout <previous-stable-commit>

# 2. Rebuild and restart the web container
docker compose --env-file .env -f docker/docker-compose.yml up -d --build --no-deps web
```
