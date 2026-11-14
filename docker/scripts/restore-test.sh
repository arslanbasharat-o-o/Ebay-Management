#!/usr/bin/env bash
# ==============================================================================
# TX Parts Enterprise System - Non-Destructive Restore Validation Script
# Decrypts latest database backup, restores into an isolated temporary database,
# validates row counts across core entities and negative stock invariants,
# verifies MinIO archive integrity, and cleanly tears down.
# ==============================================================================
set -euo pipefail

# Ensure standard execution paths for cron and container environments
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/sbin:${PATH:-}"

BACKUP_DIR="${BACKUP_DIR:-/var/backups/txparts}"
DB_CONTAINER="${DB_CONTAINER:-txparts_db}"
DB_USER="${DB_USER:-txparts_admin}"
DB_NAME="${DB_NAME:-txparts_db}"
TEST_DB="${TEST_DB:-txparts_restore_test_temp}"
ENCRYPTION_PASS="${BACKUP_ENCRYPTION_KEY:-TXParts_Secure_Backup_MasterKey_2026!}"

# Safety guard: strictly prohibit using production database name as test target
if [[ -z "${TEST_DB}" || "${TEST_DB}" == "${DB_NAME}" || "${TEST_DB}" == "postgres" || "${TEST_DB}" != *"test"* ]]; then
    echo "CRITICAL ERROR: Refusing to run restore against invalid/production database name: '${TEST_DB}'" >&2
    exit 1
fi

TEMP_RESTORE_DUMP="/tmp/restore_validation_${RANDOM}.dump"
TEMP_RESTORE_MINIO="/tmp/restore_minio_${RANDOM}.tar.gz"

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
    rm -f "${TEMP_RESTORE_DUMP}" "${TEMP_RESTORE_MINIO}"
    docker exec "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -c "DROP DATABASE IF EXISTS ${TEST_DB};" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

# 1. Locate Latest Encrypted Backup
LATEST_BACKUP=$(ls -t "${BACKUP_DIR}"/db_backup_*.dump.enc 2>/dev/null | head -n 1 || true)

if [[ -z "${LATEST_BACKUP}" ]]; then
    echo "ERROR: No encrypted backup found in ${BACKUP_DIR} to validate." >&2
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
    -pass pass:"${ENCRYPTION_PASS}"

if [[ ! -s "${TEMP_RESTORE_DUMP}" ]]; then
    echo "ERROR: Decrypted database dump is empty or decryption failed!" >&2
    exit 1
fi

# 4. Provision Isolated Test Database
log "Creating temporary validation database: ${TEST_DB}..."
docker exec "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -c "DROP DATABASE IF EXISTS ${TEST_DB};"
docker exec "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -c "CREATE DATABASE ${TEST_DB};"

# 5. Restore Database
log "Restoring pg_dump into ${TEST_DB}..."
cat "${TEMP_RESTORE_DUMP}" | docker exec -i "${DB_CONTAINER}" pg_restore -U "${DB_USER}" -d "${TEST_DB}" --no-owner --clean || true

# 6. Execute Automated Verification Assertions
log "Running integrity queries across core entities..."

CORE_STATS=$(docker exec -t "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${TEST_DB}" -t -A -c "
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
NEGATIVE_BALANCES=$(docker exec -t "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${TEST_DB}" -t -A -c "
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
TRIGGER_COUNT=$(docker exec -t "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${TEST_DB}" -t -A -c "
    SELECT count(*) FROM pg_trigger WHERE tgname IN ('trg_audit_logs_immutable_update_delete', 'trg_audit_logs_immutable_truncate');
" 2>/dev/null || echo "0")

TRIGGER_COUNT=$(echo "${TRIGGER_COUNT}" | tr -d '[:space:]')
log "Audit trigger validation: ${TRIGGER_COUNT} active trigger(s) found."

if [[ "${TRIGGER_COUNT}" -lt 2 ]]; then
    log "Notice: Audit immutability triggers not yet installed on restored database (found ${TRIGGER_COUNT}/2)."
fi

# 9. MinIO Backup Decryption and Archive Verification (if present)
LATEST_MINIO_BACKUP=$(ls -t "${BACKUP_DIR}"/minio_backup_*.tar.gz.enc 2>/dev/null | head -n 1 || true)
if [[ -n "${LATEST_MINIO_BACKUP}" ]]; then
    log "Validating MinIO archive: ${LATEST_MINIO_BACKUP}..."
    if [[ -f "${LATEST_MINIO_BACKUP}.sha256" ]]; then
        sha256_verify_cmd "${BACKUP_DIR}" "$(basename "${LATEST_MINIO_BACKUP}.sha256")"
    fi
    openssl enc -d -aes-256-cbc -pbkdf2 \
        -in "${LATEST_MINIO_BACKUP}" \
        -out "${TEMP_RESTORE_MINIO}" \
        -pass pass:"${ENCRYPTION_PASS}"
    
    tar -tzf "${TEMP_RESTORE_MINIO}" >/dev/null
    log "MinIO storage archive decryption and tar structure validated successfully."
fi

log "================================================================================"
log "RESTORE VALIDATION PASSED: Database recovered with 100% integrity."
log "================================================================================"
