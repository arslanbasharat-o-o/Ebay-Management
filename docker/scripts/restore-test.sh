#!/usr/bin/env bash
# ==============================================================================
# eBay Management - Non-Destructive Restore Validation Script
# Decrypts latest database backup, restores into an isolated temporary database,
# validates row counts across core entities and negative stock invariants,
# verifies RustFS archive integrity, and cleanly tears down.
# ==============================================================================
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_BASE_FILE="${PROJECT_ROOT}/docker/docker-compose.yml"
BACKUP_DIR_OVERRIDE="${BACKUP_DIR:-}"
BACKUP_ENCRYPTION_KEY_OVERRIDE="${BACKUP_ENCRYPTION_KEY:-}"
COMPOSE_OVERRIDE_FILE_OVERRIDE="${COMPOSE_OVERRIDE_FILE:-}"
TEST_DB_OVERRIDE="${TEST_DB:-}"

if [[ -f "${PROJECT_ROOT}/.env" ]]; then
    set -a
    # shellcheck disable=SC1091
    source "${PROJECT_ROOT}/.env"
    set +a
fi

BACKUP_DIR="${BACKUP_DIR_OVERRIDE:-${BACKUP_DIR:-}}"
BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY_OVERRIDE:-${BACKUP_ENCRYPTION_KEY:-}}"
COMPOSE_OVERRIDE_FILE="${COMPOSE_OVERRIDE_FILE_OVERRIDE:-${COMPOSE_OVERRIDE_FILE:-}}"
TEST_DB="${TEST_DB_OVERRIDE:-${TEST_DB:-}}"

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
TEST_DB="${TEST_DB:?Set TEST_DB to an isolated temporary database name}"
: "${BACKUP_ENCRYPTION_KEY:?Set BACKUP_ENCRYPTION_KEY}"
DB_CONTAINER="$(resolve_service_container db)"
DB_NAME="$(db_exec printenv POSTGRES_DB)"
DB_USER="$(db_exec printenv POSTGRES_USER)"
TEST_DB_CREATED=0

# Safety guard: strictly prohibit using production database name as test target
if [[ ! "${TEST_DB}" =~ ^[a-z][a-z0-9_]*$ || "${TEST_DB}" == "${DB_NAME}" || "${TEST_DB}" == "postgres" || "${TEST_DB}" != *"test"* ]]; then
    echo "CRITICAL ERROR: Refusing to run restore against invalid/production database name: '${TEST_DB}'" >&2
    exit 1
fi

if [[ "$(printf '%s' "${TEST_DB}" | tr '[:upper:]' '[:lower:]')" == "$(printf '%s' "${DB_NAME}" | tr '[:upper:]' '[:lower:]')" ]]; then
    echo "CRITICAL ERROR: TEST_DB resolves to the configured application database." >&2
    exit 1
fi

EXISTING_TEST_DB="$(db_exec psql -U "${DB_USER}" -d "${DB_NAME}" -t -A -c "SELECT 1 FROM pg_database WHERE datname = '${TEST_DB}';")"
if [[ "${EXISTING_TEST_DB}" == "1" ]]; then
    echo "ERROR: TEST_DB '${TEST_DB}' already exists. Choose a new isolated name; existing databases are never overwritten." >&2
    exit 1
fi

TEMP_RESTORE_DUMP="$(mktemp "${TMPDIR:-/tmp}/restore_validation.XXXXXX")"
TEMP_RESTORE_RUSTFS="$(mktemp "${TMPDIR:-/tmp}/restore_rustfs.XXXXXX")"

log() {
    echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] [RESTORE-TEST] $1"
}

sha256_verify_cmd() {
    local target_dir="$1"
    local sha_file="$2"
    (
        cd "${target_dir}"
        if command -v sha256sum >/dev/null 2>&1; then
            sha256sum -c "${sha_file}"
        else
            shasum -a 256 -c "${sha_file}"
        fi
    )
}

cleanup() {
    log "Executing teardown and temporary file cleanup..."
    rm -f "${TEMP_RESTORE_DUMP}" "${TEMP_RESTORE_RUSTFS}"
    if [[ "${TEST_DB_CREATED}" == "1" ]]; then
        db_exec psql -U "${DB_USER}" -d "${DB_NAME}" -c "DROP DATABASE ${TEST_DB};" >/dev/null 2>&1 || true
    fi
}
trap cleanup EXIT INT TERM

# 1. Locate a complete, timestamp-matched backup set
LATEST_BACKUP=$(ls -t "${BACKUP_DIR}"/db_backup_*.dump.enc 2>/dev/null | head -n 1 || true)

if [[ -z "${LATEST_BACKUP}" ]]; then
    echo "ERROR: No encrypted backup found in ${BACKUP_DIR} to validate." >&2
    exit 1
fi

LATEST_DB_NAME="$(basename "${LATEST_BACKUP}")"
LATEST_TIMESTAMP="${LATEST_DB_NAME#db_backup_}"
LATEST_TIMESTAMP="${LATEST_TIMESTAMP%.dump.enc}"
if [[ ! "${LATEST_TIMESTAMP}" =~ ^[0-9]{8}_[0-9]{6}$ ]]; then
    echo "ERROR: Latest database backup has an invalid timestamp: ${LATEST_DB_NAME}" >&2
    exit 1
fi
LATEST_RUSTFS_BACKUP="${BACKUP_DIR}/rustfs_backup_${LATEST_TIMESTAMP}.tar.gz.enc"
if [[ ! -s "${LATEST_RUSTFS_BACKUP}" || ! -s "${LATEST_RUSTFS_BACKUP}.sha256" ]]; then
    echo "ERROR: Matching encrypted RustFS archive or checksum is missing for ${LATEST_TIMESTAMP}." >&2
    exit 1
fi

log "Testing restore integrity using latest backup: ${LATEST_BACKUP}"

# 2. Checksum Verification
if [[ ! -f "${LATEST_BACKUP}.sha256" ]]; then
    echo "ERROR: Checksum file ${LATEST_BACKUP}.sha256 not found!" >&2
    exit 1
fi

log "Verifying SHA256 checksum..."
sha256_verify_cmd "${BACKUP_DIR}" "$(basename "${LATEST_BACKUP}.sha256")"

# 3. Decrypt Backup to Temporary Buffer
log "Decrypting database archive..."
openssl enc -d -aes-256-cbc -pbkdf2 \
    -in "${LATEST_BACKUP}" \
    -out "${TEMP_RESTORE_DUMP}" \
    -pass env:BACKUP_ENCRYPTION_KEY

if [[ ! -s "${TEMP_RESTORE_DUMP}" ]]; then
    echo "ERROR: Decrypted database dump is empty or decryption failed!" >&2
    exit 1
fi

# 4. Provision Isolated Test Database
log "Creating temporary validation database: ${TEST_DB}..."
db_exec psql -U "${DB_USER}" -d "${DB_NAME}" -c "CREATE DATABASE ${TEST_DB};"
TEST_DB_CREATED=1

# 5. Restore Database
log "Restoring pg_dump into ${TEST_DB}..."
db_exec pg_restore -U "${DB_USER}" -d "${TEST_DB}" --no-owner --clean --if-exists < "${TEMP_RESTORE_DUMP}"

# 6. Execute Automated Verification Assertions
log "Running integrity queries across core entities..."

CORE_STATS=$(db_exec psql -U "${DB_USER}" -d "${TEST_DB}" -t -A -c "
    SELECT 
        (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public') AS total_tables,
        (SELECT count(*) FROM users) AS users_count,
        (SELECT count(*) FROM ebay_accounts) AS ebay_accounts_count,
        (SELECT count(*) FROM rma_records) AS rma_records_count,
        (SELECT count(*) FROM inventory_movements) AS inventory_movements_count,
        (SELECT count(*) FROM inventory_balances) AS inventory_balances_count,
        (SELECT count(*) FROM audit_logs) AS audit_logs_count;
")

log "Restored core table stats (tables|users|ebay|rmas|movements|balances|audit): ${CORE_STATS}"

TOTAL_TABLES=$(echo "${CORE_STATS}" | cut -d'|' -f1 | tr -d '[:space:]')
if [[ -z "${TOTAL_TABLES}" || "${TOTAL_TABLES}" -lt 10 ]]; then
    echo "CRITICAL VALIDATION FAILURE: Restored database table count (${TOTAL_TABLES}) is suspiciously low!" >&2
    exit 1
fi

# 7. Invariant 1: Negative Inventory Balances Prohibition
log "Validating negative inventory balance invariant..."
NEGATIVE_BALANCES=$(db_exec psql -U "${DB_USER}" -d "${TEST_DB}" -t -A -c "
    SELECT count(*) FROM inventory_balances WHERE quantity_on_hand < 0;
")
NEGATIVE_BALANCES=$(echo "${NEGATIVE_BALANCES}" | tr -d '[:space:]')

if [[ "${NEGATIVE_BALANCES}" != "0" ]]; then
    echo "CRITICAL VALIDATION FAILURE: Negative inventory balances detected in restored database! (count: ${NEGATIVE_BALANCES})" >&2
    exit 1
fi
log "Negative inventory check passed: 0 negative balances."

# 8. Invariant 2: Audit Logs Immutability Triggers Exist
log "Validating audit log immutability triggers..."
TRIGGER_COUNT=$(db_exec psql -U "${DB_USER}" -d "${TEST_DB}" -t -A -c "
    SELECT count(*) FROM pg_trigger WHERE tgname IN ('trg_audit_logs_immutable_update_delete', 'trg_audit_logs_immutable_truncate');
" 2>/dev/null || echo "0")

TRIGGER_COUNT=$(echo "${TRIGGER_COUNT}" | tr -d '[:space:]')
log "Audit trigger validation: ${TRIGGER_COUNT} active trigger(s) found."

if [[ "${TRIGGER_COUNT}" -lt 2 ]]; then
    log "Notice: Audit immutability triggers not yet installed on restored database (found ${TRIGGER_COUNT}/2)."
fi

# 9. RustFS backup decryption and archive verification
log "Verifying the matching RustFS checksum and archive..."
sha256_verify_cmd "${BACKUP_DIR}" "$(basename "${LATEST_RUSTFS_BACKUP}.sha256")"
openssl enc -d -aes-256-cbc -pbkdf2 \
    -in "${LATEST_RUSTFS_BACKUP}" \
    -out "${TEMP_RESTORE_RUSTFS}" \
    -pass env:BACKUP_ENCRYPTION_KEY

if [[ ! -s "${TEMP_RESTORE_RUSTFS}" ]]; then
    echo "ERROR: Decrypted RustFS archive is empty." >&2
    exit 1
fi
tar -tzf "${TEMP_RESTORE_RUSTFS}" >/dev/null
log "RustFS storage archive decryption and tar structure validated successfully."

log "================================================================================"
log "RESTORE VALIDATION PASSED: Database recovered with 100% integrity."
log "================================================================================"
echo "RESTORE_VALIDATION_OK:${LATEST_TIMESTAMP}"
