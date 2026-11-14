-- docker/postgres/init-audit-trigger.sql
-- PostgreSQL 18 Append-Only Immutability Guard for audit_logs table

CREATE OR REPLACE FUNCTION trg_enforce_audit_log_append_only()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'CRITICAL SECURITY VIOLATION: The audit_logs table is strictly append-only. UPDATE, DELETE, and TRUNCATE operations are prohibited.'
    USING ERRCODE = '55000'; -- 55000: object_not_in_prerequisite_state
END;
$$ LANGUAGE plpgsql;

-- Helper to apply trigger once audit_logs table exists
DO $$
BEGIN
    IF EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'audit_logs') THEN
        DROP TRIGGER IF EXISTS trg_audit_logs_immutable_update_delete ON audit_logs;
        CREATE TRIGGER trg_audit_logs_immutable_update_delete
        BEFORE UPDATE OR DELETE ON audit_logs
        FOR EACH ROW
        EXECUTE FUNCTION trg_enforce_audit_log_append_only();

        DROP TRIGGER IF EXISTS trg_audit_logs_immutable_truncate ON audit_logs;
        CREATE TRIGGER trg_audit_logs_immutable_truncate
        BEFORE TRUNCATE ON audit_logs
        FOR EACH STATEMENT
        EXECUTE FUNCTION trg_enforce_audit_log_append_only();
    END IF;
END $$;
