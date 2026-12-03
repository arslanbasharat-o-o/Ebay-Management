#!/usr/bin/env bash
# Create, restore-verify, and rotate to one production backup set.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"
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
BACKUP_DIR="${BACKUP_DIR:?Set BACKUP_DIR}"
TEST_DB="${TEST_DB:?Set TEST_DB for an isolated restore check}"
BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:?Set BACKUP_ENCRYPTION_KEY}"

mkdir -p "${BACKUP_DIR}"
CREATED_TIMESTAMP=""
BACKUP_SET_VERIFIED=0

remove_backup_set() {
    local timestamp="$1"
    if [[ ! "${timestamp}" =~ ^[0-9]{8}_[0-9]{6}$ ]]; then
        echo "ERROR: Refusing to remove a backup set with an invalid timestamp." >&2
        return 1
    fi
    rm -f -- \
        "${BACKUP_DIR}/db_backup_${timestamp}.dump.enc" \
        "${BACKUP_DIR}/db_backup_${timestamp}.dump.enc.sha256" \
        "${BACKUP_DIR}/rustfs_backup_${timestamp}.tar.gz.enc" \
        "${BACKUP_DIR}/rustfs_backup_${timestamp}.tar.gz.enc.sha256"
}

cleanup_unverified_set() {
    local status=$?
    if [[ "${status}" -ne 0 && -n "${CREATED_TIMESTAMP}" && "${BACKUP_SET_VERIFIED}" != "1" ]]; then
        echo "Removing only the unverified backup set ${CREATED_TIMESTAMP}; older backups remain." >&2
        remove_backup_set "${CREATED_TIMESTAMP}" || true
    fi
    return "${status}"
}
trap cleanup_unverified_set EXIT

BACKUP_OUTPUT="$(/bin/bash "${SCRIPT_DIR}/backup.sh")"
printf '%s\n' "${BACKUP_OUTPUT}"
CREATED_TIMESTAMP="$(printf '%s\n' "${BACKUP_OUTPUT}" | sed -n 's/^BACKUP_SET_CREATED://p' | tail -n 1)"
if [[ ! "${CREATED_TIMESTAMP}" =~ ^[0-9]{8}_[0-9]{6}$ ]]; then
    echo "ERROR: Backup script did not report a complete backup set." >&2
    exit 1
fi

for artifact in \
    "${BACKUP_DIR}/db_backup_${CREATED_TIMESTAMP}.dump.enc" \
    "${BACKUP_DIR}/db_backup_${CREATED_TIMESTAMP}.dump.enc.sha256" \
    "${BACKUP_DIR}/rustfs_backup_${CREATED_TIMESTAMP}.tar.gz.enc" \
    "${BACKUP_DIR}/rustfs_backup_${CREATED_TIMESTAMP}.tar.gz.enc.sha256"; do
    if [[ ! -s "${artifact}" ]]; then
        echo "ERROR: Backup set is incomplete: ${artifact}" >&2
        exit 1
    fi
done

echo "Verifying the new backup by restoring it into ${TEST_DB}."
BACKUP_DIR="${BACKUP_DIR}" \
BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY}" \
COMPOSE_OVERRIDE_FILE="${COMPOSE_OVERRIDE_FILE:-}" \
TEST_DB="${TEST_DB}" \
    /bin/bash "${SCRIPT_DIR}/restore-test.sh"
BACKUP_SET_VERIFIED=1

KEEP_DB="db_backup_${CREATED_TIMESTAMP}.dump.enc"
KEEP_RUSTFS="rustfs_backup_${CREATED_TIMESTAMP}.tar.gz.enc"
shopt -s nullglob
for artifact in "${BACKUP_DIR}"/db_backup_* "${BACKUP_DIR}"/rustfs_backup_*; do
    [[ -f "${artifact}" ]] || continue
    basename="${artifact##*/}"
    case "${basename}" in
        "${KEEP_DB}"|"${KEEP_DB}.sha256"|"${KEEP_RUSTFS}"|"${KEEP_RUSTFS}.sha256")
            ;;
        *)
            rm -f -- "${artifact}"
            ;;
    esac
done

REMAINING_BACKUPS=()
for artifact in "${BACKUP_DIR}"/db_backup_* "${BACKUP_DIR}"/rustfs_backup_*; do
    [[ -f "${artifact}" ]] && REMAINING_BACKUPS+=("${artifact}")
done
if [[ "${#REMAINING_BACKUPS[@]}" -ne 4 ]]; then
    echo "ERROR: Expected exactly one verified database and RustFS backup set; found ${#REMAINING_BACKUPS[@]} files." >&2
    exit 1
fi

echo "BACKUP_SET_ROTATION_OK:${CREATED_TIMESTAMP}"
