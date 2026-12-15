#!/usr/bin/env bash
# Shared Docker container resolution helpers for backup and restore scripts.
# Resolves running Compose service containers by project/service labels first so
# Docker Compose v5 full-file variable validation on unrelated profiles does not
# block exec/cp operations against the running db and rustfs containers.

resolve_service_container() {
    local service="$1"
    if [[ -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
        local cid
        cid="$(docker ps -q \
            --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME}" \
            --filter "label=com.docker.compose.service=${service}" \
            --filter "status=running" | head -n 1)"
        if [[ -n "${cid}" ]]; then
            printf '%s\n' "${cid}"
            return 0
        fi
    fi
    compose ps -q "${service}" | head -n 1
}

db_exec() {
    if [[ -n "${DB_CONTAINER:-}" ]]; then
        docker exec -i "${DB_CONTAINER}" "$@"
    else
        compose exec -T db "$@"
    fi
}
