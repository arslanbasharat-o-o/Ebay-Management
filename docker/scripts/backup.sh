#!/usr/bin/env bash
# ==============================================================================
# TX Parts Enterprise System - Automated Daily Backup Script
# Backs up PostgreSQL 18 database with AES-256-CBC encryption, MinIO data,
# generates SHA256 checksums, and enforces 30-day retention.
# ==============================================================================
set -euo pipefail

# Ensure standard execution paths for cron and container environments
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/sbin:${PATH:-}"

BACKUP_DIR="${BACKUP_DIR:-/var/backups/txparts}"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
DB_CONTAINER="${DB_CONTAINER:-txparts_db}"
MINIO_CONTAINER="${MINIO_CONTAINER:-txparts_minio}"
DB_NAME="${DB_NAME:-txparts_db}"
DB_USER="${DB_USER:-txparts_admin}"
RETENTION_DAYS=30
ENCRYPTION_PASS="${BACKUP_ENCRYPTION_KEY:-TXParts_Secure_Backup_MasterKey_2026!}"

TEMP_DB_DUMP="/tmp/db_${TIMESTAMP}.dump"
TEMP_MINIO_TAR="/tmp/minio_${TIMESTAMP}.tar.gz"

cleanup() {
    rm -f "${TEMP_DB_DUMP}" "${TEMP_MINIO_TAR}"
}
trap cleanup EXIT INT TERM

mkdir -p "${BACKUP_DIR}"

log() {
    echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] [BACKUP] $1"
}

sha256_cmd() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1"
    else
        shasum -a 256 "$1"
    fi
}

log "Starting automated backup procedure..."

# 1. Database Backup (pg_dump custom format)
# Note: Omitting -t flag prevents pseudo-TTY CRLF byte mutation in binary pg_dump stream
FINAL_DB_ENC="${BACKUP_DIR}/db_backup_${TIMESTAMP}.dump.enc"

log "Executing pg_dump from container ${DB_CONTAINER}..."
docker exec "${DB_CONTAINER}" pg_dump -U "${DB_USER}" -d "${DB_NAME}" -Fc > "${TEMP_DB_DUMP}"

if [[ ! -s "${TEMP_DB_DUMP}" ]]; then
    echo "ERROR: pg_dump produced an empty database dump!" >&2
    exit 1
fi

log "Encrypting database backup with OpenSSL AES-256-CBC..."
openssl enc -aes-256-cbc -salt -pbkdf2 \
    -in "${TEMP_DB_DUMP}" \
    -out "${FINAL_DB_ENC}" \
    -pass pass:"${ENCRYPTION_PASS}"

log "Generating SHA256 checksum for database backup..."
(cd "${BACKUP_DIR}" && sha256_cmd "$(basename "${FINAL_DB_ENC}")" > "$(basename "${FINAL_DB_ENC}").sha256")

# 2. MinIO Storage Volume Archive via docker cp stream
FINAL_MINIO_ENC="${BACKUP_DIR}/minio_backup_${TIMESTAMP}.tar.gz.enc"

log "Archiving MinIO storage files via container copy stream..."
docker cp "${MINIO_CONTAINER}:/data" - | gzip > "${TEMP_MINIO_TAR}"

if [[ -s "${TEMP_MINIO_TAR}" ]]; then
    log "Encrypting MinIO archive with AES-256-CBC..."
    openssl enc -aes-256-cbc -salt -pbkdf2 \
        -in "${TEMP_MINIO_TAR}" \
        -out "${FINAL_MINIO_ENC}" \
        -pass pass:"${ENCRYPTION_PASS}"
    (cd "${BACKUP_DIR}" && sha256_cmd "$(basename "${FINAL_MINIO_ENC}")" > "$(basename "${FINAL_MINIO_ENC}").sha256")
else
    log "Warning: MinIO data archive was empty; skipped storage backup."
fi

# 3. Enforce 30-Day Retention Policy
log "Applying ${RETENTION_DAYS}-day retention cleanup in ${BACKUP_DIR}..."
find "${BACKUP_DIR}" -type f \( -name "db_backup_*" -o -name "minio_backup_*" \) -mtime "+${RETENTION_DAYS}" -exec rm -vf {} \;

log "SUCCESS: Backup completed successfully."
log "Database Archive: ${FINAL_DB_ENC}"
log "SHA256: $(cat "${FINAL_DB_ENC}.sha256")"
