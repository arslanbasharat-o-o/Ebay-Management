#!/usr/bin/env bash
# ==============================================================================
# eBay RMA System - Backup Script
# Backs up PostgreSQL 18 database with AES-256-CBC encryption, RustFS data,
# writes SHA256 checksums for a complete production backup set.
# ==============================================================================
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_BASE_FILE="${PROJECT_ROOT}/docker/docker-compose.yml"
BACKUP_DIR_OVERRIDE="${BACKUP_DIR:-}"
BACKUP_ENCRYPTION_KEY_OVERRIDE="${BACKUP_ENCRYPTION_KEY:-}"
COMPOSE_OVERRIDE_FILE_OVERRIDE="${COMPOSE_OVERRIDE_FILE:-}"

if [[ -f "${PROJECT_ROOT}/.env" ]]; then
    set -a
    # shellcheck disable=SC1091
    source "${PROJECT_ROOT}/.env"
    set +a
fi

BACKUP_DIR="${BACKUP_DIR_OVERRIDE:-${BACKUP_DIR:-}}"
BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY_OVERRIDE:-${BACKUP_ENCRYPTION_KEY:-}}"
COMPOSE_OVERRIDE_FILE="${COMPOSE_OVERRIDE_FILE_OVERRIDE:-${COMPOSE_OVERRIDE_FILE:-}}"

COMPOSE_FILE_ARGS=(-f "${COMPOSE_BASE_FILE}")
if [[ -n "${COMPOSE_OVERRIDE_FILE:-}" ]]; then
    COMPOSE_FILE_ARGS+=(-f "${COMPOSE_OVERRIDE_FILE}")
fi

compose() {
    docker compose --project-directory "${PROJECT_ROOT}" "${COMPOSE_FILE_ARGS[@]}" "$@"
}

# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib-compose.sh"

BACKUP_DIR="${BACKUP_DIR:?Set BACKUP_DIR}"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
: "${BACKUP_ENCRYPTION_KEY:?Set BACKUP_ENCRYPTION_KEY}"
DB_CONTAINER="$(resolve_service_container db)"
DB_NAME="$(db_exec printenv POSTGRES_DB)"
DB_USER="$(db_exec printenv POSTGRES_USER)"
RUSTFS_CONTAINER="$(resolve_service_container rustfs)"

if [[ -z "${DB_NAME}" || -z "${DB_USER}" || -z "${RUSTFS_CONTAINER}" ]]; then
    echo "ERROR: Database and RustFS Compose services must be running." >&2
    exit 1
fi

TEMP_DB_DUMP="$(mktemp "${TMPDIR:-/tmp}/db_${TIMESTAMP}.XXXXXX")"
TEMP_RUSTFS_TAR="$(mktemp "${TMPDIR:-/tmp}/rustfs_${TIMESTAMP}.XXXXXX")"
FINAL_DB_ENC="${BACKUP_DIR}/db_backup_${TIMESTAMP}.dump.enc"
FINAL_RUSTFS_ENC="${BACKUP_DIR}/rustfs_backup_${TIMESTAMP}.tar.gz.enc"
BACKUP_SET_STARTED=0
BACKUP_SET_COMPLETE=0

cleanup() {
    rm -f "${TEMP_DB_DUMP}" "${TEMP_RUSTFS_TAR}"
    if [[ "${BACKUP_SET_STARTED}" == "1" && "${BACKUP_SET_COMPLETE}" != "1" ]]; then
        rm -f -- \
            "${FINAL_DB_ENC}" "${FINAL_DB_ENC}.sha256" \
            "${FINAL_RUSTFS_ENC}" "${FINAL_RUSTFS_ENC}.sha256"
    fi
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

log "Starting encrypted production backup..."

# 1. Database Backup (pg_dump custom format)
# Note: Omitting -t flag prevents pseudo-TTY CRLF byte mutation in binary pg_dump stream
if [[ -e "${FINAL_DB_ENC}" || -e "${FINAL_DB_ENC}.sha256" || -e "${FINAL_RUSTFS_ENC}" || -e "${FINAL_RUSTFS_ENC}.sha256" ]]; then
    echo "ERROR: Backup set already exists for timestamp ${TIMESTAMP}; refusing to overwrite it." >&2
    exit 1
fi
BACKUP_SET_STARTED=1

log "Executing pg_dump from the database service..."
db_exec pg_dump -U "${DB_USER}" -d "${DB_NAME}" -Fc > "${TEMP_DB_DUMP}"

if [[ ! -s "${TEMP_DB_DUMP}" ]]; then
    echo "ERROR: pg_dump produced an empty database dump!" >&2
    exit 1
fi

log "Encrypting database backup with OpenSSL AES-256-CBC..."
openssl enc -aes-256-cbc -salt -pbkdf2 \
    -in "${TEMP_DB_DUMP}" \
    -out "${FINAL_DB_ENC}" \
    -pass env:BACKUP_ENCRYPTION_KEY
if [[ ! -s "${FINAL_DB_ENC}" ]]; then
    echo "ERROR: Encrypted database backup is empty." >&2
    exit 1
fi

log "Generating SHA256 checksum for database backup..."
(cd "${BACKUP_DIR}" && sha256_cmd "$(basename "${FINAL_DB_ENC}")" > "$(basename "${FINAL_DB_ENC}").sha256")

# 2. RustFS storage volume archive via docker cp stream
log "Archiving RustFS storage files..."
docker cp "${RUSTFS_CONTAINER}:/data" - | gzip > "${TEMP_RUSTFS_TAR}"

if [[ ! -s "${TEMP_RUSTFS_TAR}" ]] || ! tar -tzf "${TEMP_RUSTFS_TAR}" >/dev/null 2>&1; then
    echo "ERROR: RustFS archive is empty or invalid; refusing an incomplete backup set." >&2
    exit 1
fi

log "Encrypting RustFS archive with AES-256-CBC..."
openssl enc -aes-256-cbc -salt -pbkdf2 \
    -in "${TEMP_RUSTFS_TAR}" \
    -out "${FINAL_RUSTFS_ENC}" \
    -pass env:BACKUP_ENCRYPTION_KEY
if [[ ! -s "${FINAL_RUSTFS_ENC}" ]]; then
    echo "ERROR: Encrypted RustFS backup is empty." >&2
    exit 1
fi
(cd "${BACKUP_DIR}" && sha256_cmd "$(basename "${FINAL_RUSTFS_ENC}")" > "$(basename "${FINAL_RUSTFS_ENC}").sha256")

log "Verifying checksums for both backup archives..."
(
    cd "${BACKUP_DIR}"
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum -c "$(basename "${FINAL_DB_ENC}").sha256" "$(basename "${FINAL_RUSTFS_ENC}").sha256"
    else
        shasum -a 256 -c "$(basename "${FINAL_DB_ENC}").sha256" "$(basename "${FINAL_RUSTFS_ENC}").sha256"
    fi
)

BACKUP_SET_COMPLETE=1
log "Backup archives and checksums are ready for restore validation."
echo "BACKUP_SET_CREATED:${TIMESTAMP}"
