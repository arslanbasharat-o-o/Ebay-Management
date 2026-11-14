# Production Deployment Guide: eBay RMA & Warehouse System

This document outlines the production deployment topology, container orchestration, SSL/TLS reverse proxy setup, database migration process, backup/restore strategy, and health check monitoring.

---

## 1. Production Topology

The production environment is packaged as a multi-container Docker Compose service cluster on an isolated internal network:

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
┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
│  PostgreSQL 18   │  │     Redis 7      │  │     MinIO S3     │
│  Relational DB   │  │  Session Cache   │  │  Private Storage │
│ (127.0.0.1:5432) │  │ (127.0.0.1:6379) │  │   (MinIO/S3)     │
└──────────────────┘  └──────────────────┘  └──────────────────┘
```

Only Caddy binds to public host ports (`80` and `443`). PostgreSQL and Redis are bound exclusively to `127.0.0.1` and communicate with Next.js over an internal Docker bridge network (`internal_net`).

---

## 2. Prerequisites

- **Host Operating System**: Linux (Ubuntu 22.04 LTS or 24.04 LTS recommended)
- **Docker Engine**: `v24.0+`
- **Docker Compose**: `v2.20+`
- **Domain Name**: Registered DNS pointing to the host's public IPv4 (for example, `your-domain.example`)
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
   # DATABASE_URL_DOCKER, REDIS_URL_DOCKER, and S3_ENDPOINT_DOCKER must use
   # the Docker service names shown in docker/docker-compose.yml.
   ```

---

## 4. Deployment Execution

### Step 1: Build and Launch Containers
```bash
docker compose --env-file .env -f docker/docker-compose.yml up -d --build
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

### Step 4: Bootstrap the Super Administrator Account
Set `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME`, and `BOOTSTRAP_ADMIN_PASSWORD` in `.env` for the initial setup, then run the one-off maintenance service:
```bash
docker compose --env-file .env -f docker/docker-compose.yml --profile maintenance run --rm bootstrap-admin
```
The script runs only when the users table is empty. Remove the bootstrap values from `.env` after setup. Log in and enroll Two-Factor Authentication (TOTP).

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
The backup script (`docker/scripts/backup.sh`) archives the PostgreSQL database and MinIO object data, encrypts both archives with OpenSSL AES-256-CBC, and writes SHA-256 checksums:

```bash
# Execute manual backup
./docker/scripts/backup.sh
```

### Automated Backup Schedule (Cron)
Add the backup job to the host's crontab (`crontab -e`):
```cron
# Run daily database backup at 02:00 UTC
0 2 * * * /path/to/docker/scripts/backup.sh >> /var/log/rma-backup.log 2>&1
```

### Disaster Recovery & Restoration Verification
Verify backup restoration using the automated restore test harness (`docker/scripts/restore-test.sh`):
```bash
./docker/scripts/restore-test.sh
```
Set `BACKUP_DIR`, `BACKUP_ENCRYPTION_KEY`, and a test-only `TEST_DB` name in the root `.env` first. The script selects the latest backup in `BACKUP_DIR`, restores it to the isolated test database, checks inventory and audit invariants, and drops the test database when it exits.

---

## 7. Updates & Rollbacks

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
