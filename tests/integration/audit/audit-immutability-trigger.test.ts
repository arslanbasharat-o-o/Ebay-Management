import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "pg";
import fs from "fs";
import path from "path";

describe("F11 Adversarial Integration: PostgreSQL Audit Log Append-Only Immutability Guard", () => {
  let client: Client;
  const TEST_TABLE = "test_audit_logs_immutability";

  beforeAll(async () => {
    client = new Client({
      connectionString:
        process.env.DATABASE_URL ||
        "postgresql://txparts_admin:txparts_secure_pass@localhost:5432/txparts_db",
    });

    await client.connect();

    // 1. Ensure function trg_enforce_audit_log_append_only is created in DB
    const triggerSqlPath = path.resolve(__dirname, "../../../docker/postgres/init-audit-trigger.sql");
    const triggerSql = fs.readFileSync(triggerSqlPath, "utf-8");
    await client.query(triggerSql);

    // 2. Create isolated test table matching audit_logs schema
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${TEST_TABLE} (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        actor_id TEXT NOT NULL,
        actor_email TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        old_values JSONB,
        new_values JSONB,
        diff JSONB,
        metadata JSONB,
        request_ip TEXT NOT NULL,
        user_agent TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
      );
    `);

    // 3. Attach append-only immutability triggers to the test table
    await client.query(`
      DROP TRIGGER IF EXISTS trg_test_audit_immutable_update_delete ON ${TEST_TABLE};
      CREATE TRIGGER trg_test_audit_immutable_update_delete
      BEFORE UPDATE OR DELETE ON ${TEST_TABLE}
      FOR EACH ROW
      EXECUTE FUNCTION trg_enforce_audit_log_append_only();

      DROP TRIGGER IF EXISTS trg_test_audit_immutable_truncate ON ${TEST_TABLE};
      CREATE TRIGGER trg_test_audit_immutable_truncate
      BEFORE TRUNCATE ON ${TEST_TABLE}
      FOR EACH STATEMENT
      EXECUTE FUNCTION trg_enforce_audit_log_append_only();
    `);
  });

  afterAll(async () => {
    if (client) {
      try {
        // Drop ONLY the isolated test table, NEVER drop the production audit_logs table!
        await client.query(`DROP TABLE IF EXISTS ${TEST_TABLE} CASCADE;`);
      } catch (err) {
        console.error("Error cleaning up test_audit_logs_immutability:", err);
      }
      await client.end();
    }
  });

  it("verifies production audit_logs table has active append-only immutability triggers", async () => {
    const res = await client.query(`
      SELECT tgname FROM pg_trigger 
      WHERE tgname IN ('trg_audit_logs_immutable_update_delete', 'trg_audit_logs_immutable_truncate');
    `);
    expect(res.rowCount).toBeGreaterThanOrEqual(2);
  });

  it("permits INSERT operations to append new audit trail records", async () => {
    const res = await client.query(`
      INSERT INTO ${TEST_TABLE} (
        actor_id, actor_email, actor_role, action, entity_type, entity_id,
        old_values, new_values, metadata, request_ip, user_agent
      ) VALUES (
        'actor-adversary-01', 'adversary@txparts.internal', 'OPERATIONS_MANAGER',
        'RMA_STATUS_TRANSITION', 'RMA', 'RMA-2026-000001',
        '{"status": "DRAFT"}', '{"status": "ACCEPTED"}', '{"ip": "10.0.0.1"}',
        '10.0.0.1', 'Adversary-Harness/1.0'
      ) RETURNING id, action;
    `);

    expect(res.rowCount).toBe(1);
    expect(res.rows[0].action).toBe("RMA_STATUS_TRANSITION");
  });

  it("strictly prohibits UPDATE queries, raising SQLSTATE 55000", async () => {
    let thrownError: any = null;
    try {
      await client.query(`
        UPDATE ${TEST_TABLE}
        SET action = 'TAMPERED_ACTION',
            actor_email = 'hacker@malicious.com'
        WHERE actor_id = 'actor-adversary-01';
      `);
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).not.toBeNull();
    expect(thrownError.code).toBe("55000"); // SQLSTATE 55000: object_not_in_prerequisite_state
    expect(thrownError.message).toContain("CRITICAL SECURITY VIOLATION");
    expect(thrownError.message).toContain("audit_logs table is strictly append-only");
    expect(thrownError.message).toContain("UPDATE, DELETE, and TRUNCATE operations are prohibited");
  });

  it("strictly prohibits DELETE queries, raising SQLSTATE 55000", async () => {
    let thrownError: any = null;
    try {
      await client.query(`
        DELETE FROM ${TEST_TABLE}
        WHERE actor_id = 'actor-adversary-01';
      `);
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).not.toBeNull();
    expect(thrownError.code).toBe("55000");
    expect(thrownError.message).toContain("CRITICAL SECURITY VIOLATION");
    expect(thrownError.message).toContain("audit_logs table is strictly append-only");
  });

  it("strictly prohibits TRUNCATE operations, raising SQLSTATE 55000", async () => {
    let thrownError: any = null;
    try {
      await client.query(`TRUNCATE TABLE ${TEST_TABLE};`);
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).not.toBeNull();
    expect(thrownError.code).toBe("55000");
    expect(thrownError.message).toContain("CRITICAL SECURITY VIOLATION");
    expect(thrownError.message).toContain("audit_logs table is strictly append-only");
  });

  it("empirically verifies the audit log record remains intact despite tampering attempts", async () => {
    const res = await client.query(`
      SELECT actor_id, actor_email, action, entity_type, entity_id
      FROM ${TEST_TABLE}
      WHERE actor_id = 'actor-adversary-01';
    `);

    expect(res.rowCount).toBe(1);
    expect(res.rows[0].actor_id).toBe("actor-adversary-01");
    expect(res.rows[0].actor_email).toBe("adversary@txparts.internal");
    expect(res.rows[0].action).toBe("RMA_STATUS_TRANSITION");
    expect(res.rows[0].entity_id).toBe("RMA-2026-000001");
  });
});
