CREATE OR REPLACE FUNCTION public.trg_enforce_audit_log_append_only()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'CRITICAL SECURITY VIOLATION: The audit_logs table is strictly append-only. UPDATE, DELETE, and TRUNCATE operations are prohibited.'
    USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_audit_logs_immutable_update_delete ON public.audit_logs;
--> statement-breakpoint
CREATE TRIGGER trg_audit_logs_immutable_update_delete
BEFORE UPDATE OR DELETE ON public.audit_logs
FOR EACH ROW
EXECUTE FUNCTION public.trg_enforce_audit_log_append_only();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_audit_logs_immutable_truncate ON public.audit_logs;
--> statement-breakpoint
CREATE TRIGGER trg_audit_logs_immutable_truncate
BEFORE TRUNCATE ON public.audit_logs
FOR EACH STATEMENT
EXECUTE FUNCTION public.trg_enforce_audit_log_append_only();
