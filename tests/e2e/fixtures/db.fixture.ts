/**
 * Database verification helpers for eBay Management E2E tests.
 * Provides direct state assertions against PostgreSQL 18 when available,
 * or falls back to API-level assertions.
 */
import { getTestEnv } from "../../support/env";

export interface DbBalanceRecord {
  sku: string;
  locationId: string;
  state: string;
  quantityOnHand: number;
  quantityAllocated: number;
}

export interface DbAuditRecord {
  id: string;
  actorId: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export class DbHelper {
  private connectionString: string;

  constructor() {
    this.connectionString = getTestEnv("TEST_DATABASE_URL");
  }

  /**
   * Checks database reachability.
   */
  async ping(): Promise<boolean> {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      await client.query("SELECT 1;");
      await client.end();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Direct database query for an inventory balance row.
   */
  async getBalance(
    sku: string,
    locationId?: string,
    state = "AVAILABLE"
  ): Promise<DbBalanceRecord | null> {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      const res = await client.query(
        `SELECT sku, location_id as "locationId", state, quantity_on_hand as "quantityOnHand", quantity_allocated as "quantityAllocated"
         FROM inventory_balances
         WHERE sku = $1 AND ($2::text IS NULL OR location_id = $2) AND state = $3
         LIMIT 1;`,
        [sku, locationId || null, state]
      );
      await client.end();
      return res.rows[0] || null;
    } catch {
      return null;
    }
  }

  /**
   * Queries audit log entries for a given entity.
   */
  async getAuditLogs(entityType: string, entityId: string): Promise<DbAuditRecord[]> {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      const res = await client.query(
        `SELECT id, actor_id as "actorId", actor_email as "actorEmail", action, entity_type as "entityType", entity_id as "entityId", metadata, created_at as "createdAt"
         FROM audit_logs
         WHERE entity_type = $1 AND entity_id = $2
         ORDER BY created_at ASC;`,
        [entityType, entityId]
      );
      await client.end();
      return res.rows;
    } catch {
      return [];
    }
  }

  /**
   * Queries active session count for a given user.
   */
  async getActiveSessionsCount(userId: string): Promise<number> {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      const res = await client.query(
        `SELECT COUNT(*)::int as count FROM sessions WHERE user_id = $1 AND expires_at > NOW();`,
        [userId]
      );
      await client.end();
      return res.rows[0]?.count ?? 0;
    } catch {
      return 0;
    }
  }

  /**
   * Queries current sequence counter value for a given year partition.
   */
  async getLastRmaSequence(year: number = new Date().getFullYear()): Promise<number> {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      const res = await client.query(
        `SELECT last_number FROM rma_sequences WHERE year = $1;`,
        [year]
      );
      await client.end();
      return res.rows[0]?.last_number ?? 0;
    } catch {
      return 0;
    }
  }

  /**
   * Queries RMA record by its formatted RMA number.
   */
  async getRmaByNumber(rmaNumber: string) {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      const res = await client.query(
        `SELECT * FROM rma_records WHERE rma_number = $1;`,
        [rmaNumber]
      );
      await client.end();
      return res.rows[0] || null;
    } catch {
      return null;
    }
  }

  /**
   * Queries outbound shipment record by shipment number.
   */
  async getShipmentByNumber(shipmentNumber: string) {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      const res = await client.query(
        `SELECT * FROM outbound_shipments WHERE shipment_number = $1;`,
        [shipmentNumber]
      );
      await client.end();
      return res.rows[0] || null;
    } catch {
      return null;
    }
  }

  /**
   * Queries inventory movements by SKU in descending chronological order.
   */
  async getMovementsBySku(sku: string, limit = 10) {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      const res = await client.query(
        `SELECT * FROM inventory_movements WHERE sku = $1 ORDER BY created_at DESC LIMIT $2;`,
        [sku, limit]
      );
      await client.end();
      return res.rows;
    } catch {
      return [];
    }
  }

  /**
   * Arbitrary query execution against test database.
   */
  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      const res = await client.query(sql, params);
      await client.end();
      return res.rows;
    } catch {
      return [];
    }
  }

  /**
   * Execute arbitrary statement against test database.
   */
  async execute(sql: string, params: any[] = []): Promise<number> {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: this.connectionString });
      await client.connect();
      const res = await client.query(sql, params);
      await client.end();
      return res.rowCount ?? 0;
    } catch {
      return 0;
    }
  }
}

export const dbHelper = new DbHelper();
