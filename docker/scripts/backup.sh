#!/usr/bin/env bash
# ==============================================================================
# eBay RMA System - Backup Script
# Backs up PostgreSQL 18 database with AES-256-CBC encryption, MinIO data,
# generates SHA256 checksums, and applies the configured retention period.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${PROJECT_ROOT}/docker/docker-compose.yml"

if [[ -f "${PROJECT_ROOT}/.env" ]]; then
    set -a
    # shellcheck disable=SC1091
    source "${PROJECT_ROOT}/.env"
    set +a
fi

compose() {
    docker compose --project-directory "${PROJECT_ROOT}" -f "${COMPOSE_FILE}" "$@"
}

BACKUP_DIR="${BACKUP_DIR:?Set BACKUP_DIR}"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:?Set BACKUP_RETENTION_DAYS}"
: "${BACKUP_ENCRYPTION_KEY:?Set BACKUP_ENCRYPTION_KEY}"
DB_NAME="$(compose exec -T db printenv POSTGRES_DB)"
DB_USER="$(compose exec -T db printenv POSTGRES_USER)"
MINIO_CONTAINER="$(compose ps -q minio)"

if [[ ! "${RETENTION_DAYS}" =~ ^[1-9][0-9]*$ ]]; then
    echo "ERROR: BACKUP_RETENTION_DAYS must be a positive integer." >&2
    exit 1
fi

if [[ -z "${DB_NAME}" || -z "${DB_USER}" || -z "${MINIO_CONTAINER}" ]]; then
    echo "ERROR: Database and MinIO Compose services must be running." >&2
    exit 1
fi

TEMP_DB_DUMP="$(mktemp "${TMPDIR:-/tmp}/db_${TIMESTAMP}.XXXXXX")"
TEMP_MINIO_TAR="$(mktemp "${TMPDIR:-/tmp}/minio_${TIMESTAMP}.XXXXXX")"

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

log "Executing pg_dump from the database service..."
compose exec -T db pg_dump -U "${DB_USER}" -d "${DB_NAME}" -Fc > "${TEMP_DB_DUMP}"

if [[ ! -s "${TEMP_DB_DUMP}" ]]; then
    echo "ERROR: pg_dump produced an empty database dump!" >&2
    exit 1
fi

log "Encrypting database backup with OpenSSL AES-256-CBC..."
openssl enc -aes-256-cbc -salt -pbkdf2 \
    -in "${TEMP_DB_DUMP}" \
    -out "${FINAL_DB_ENC}" \
    -pass env:BACKUP_ENCRYPTION_KEY

log "Generating SHA256 checksum for database backup..."
(cd "${BACKUP_DIR}" && sha256_cmd "$(basename "${FINAL_DB_ENC}")" > "$(basename "${FINAL_DB_ENC}").sha256")

# 2. MinIO Storage Volume Archive via docker cp stream
FINAL_MINIO_ENC="${BACKUP_DIR}/minio_backup_${TIMESTAMP}.tar.gz.enc"

log "Archiving MinIO storage files..."
docker cp "${MINIO_CONTAINER}:/data" - | gzip > "${TEMP_MINIO_TAR}"

if [[ -s "${TEMP_MINIO_TAR}" ]]; then
    log "Encrypting MinIO archive with AES-256-CBC..."
    openssl enc -aes-256-cbc -salt -pbkdf2 \
        -in "${TEMP_MINIO_TAR}" \
        -out "${FINAL_MINIO_ENC}" \
        -pass env:BACKUP_ENCRYPTION_KEY
    (cd "${BACKUP_DIR}" && sha256_cmd "$(basename "${FINAL_MINIO_ENC}")" > "$(basename "${FINAL_MINIO_ENC}").sha256")
else
    log "Warning: MinIO data archive was empty; skipped storage backup."
fi

# 3. Enforce the configured retention policy
log "Applying ${RETENTION_DAYS}-day retention cleanup in ${BACKUP_DIR}..."
find "${BACKUP_DIR}" -type f \( -name "db_backup_*" -o -name "minio_backup_*" \) -mtime "+${RETENTION_DAYS}" -exec rm -vf {} \;

log "SUCCESS: Backup completed successfully."
log "Database Archive: ${FINAL_DB_ENC}"
log "SHA256: $(cat "${FINAL_DB_ENC}.sha256")"
