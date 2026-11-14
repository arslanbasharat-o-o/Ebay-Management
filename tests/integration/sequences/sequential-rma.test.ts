import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "pg";
import { db } from "@/lib/db";
import { getNextRmaNumber, parseRmaNumber } from "@/lib/db/sequences";

describe("F14 Adversarial Integration: Gapless Sequential RMA Generator", () => {
  let client: Client;
  const TEST_YEAR_1 = 2036;
  const TEST_YEAR_2 = 2037;
  const STRESS_YEAR = 2038;
  const CHECK_YEAR = 2039;

  beforeAll(async () => {
    client = new Client({
      connectionString:
        process.env.DATABASE_URL ||
        "postgresql://txparts_admin:txparts_secure_pass@localhost:5432/txparts_db",
    });

    await client.connect();

    // Clean test partitions before starting
    await client.query("DELETE FROM rma_sequences WHERE year IN ($1, $2, $3, $4);", [
      TEST_YEAR_1,
      TEST_YEAR_2,
      STRESS_YEAR,
      CHECK_YEAR,
    ]);
  });

  afterAll(async () => {
    if (client) {
      try {
        await client.query("DELETE FROM rma_sequences WHERE year IN ($1, $2, $3, $4);", [
          TEST_YEAR_1,
          TEST_YEAR_2,
          STRESS_YEAR,
          CHECK_YEAR,
        ]);
      } catch (err) {
        console.error("Cleanup error in sequential-rma.test.ts:", err);
      }
      await client.end();
    }
  });

  it("allocates RMA numbers sequentially starting at 000001", async () => {
    const rma1 = await db.transaction(async (tx) => getNextRmaNumber(tx, TEST_YEAR_1));
    const rma2 = await db.transaction(async (tx) => getNextRmaNumber(tx, TEST_YEAR_1));
    const rma3 = await db.transaction(async (tx) => getNextRmaNumber(tx, TEST_YEAR_1));

    expect(rma1).toBe(`RMA-${TEST_YEAR_1}-000001`);
    expect(rma2).toBe(`RMA-${TEST_YEAR_1}-000002`);
    expect(rma3).toBe(`RMA-${TEST_YEAR_1}-000003`);
  });

  it("guarantees ZERO GAPS under transaction rollback", async () => {
    try {
      await db.transaction(async (tx) => {
        const allocated = await getNextRmaNumber(tx, TEST_YEAR_1);
        expect(allocated).toBe(`RMA-${TEST_YEAR_1}-000004`);
        throw new Error("Simulated transactional failure before RMA record insert");
      });
    } catch (err: any) {
      expect(err.message).toContain("Simulated transactional failure");
    }

    const rmaNext = await db.transaction(async (tx) => getNextRmaNumber(tx, TEST_YEAR_1));
    expect(rmaNext).toBe(`RMA-${TEST_YEAR_1}-000004`);
  });

  it("handles calendar year rollover with complete partition isolation", async () => {
    const rma2037_1 = await db.transaction(async (tx) => getNextRmaNumber(tx, TEST_YEAR_2));
    expect(rma2037_1).toBe(`RMA-${TEST_YEAR_2}-000001`);

    const rma2036_5 = await db.transaction(async (tx) => getNextRmaNumber(tx, TEST_YEAR_1));
    expect(rma2036_5).toBe(`RMA-${TEST_YEAR_1}-000005`);

    const rma2037_2 = await db.transaction(async (tx) => getNextRmaNumber(tx, TEST_YEAR_2));
    expect(rma2037_2).toBe(`RMA-${TEST_YEAR_2}-000002`);
  });

  it("handles 50+ concurrent requests generating strictly unique, gapless sequences without deadlocks", async () => {
    await client.query("DELETE FROM rma_sequences WHERE year = $1;", [STRESS_YEAR]);

    const CONCURRENT_REQUESTS = 50;
    const promises = Array.from({ length: CONCURRENT_REQUESTS }, () =>
      db.transaction(async (tx) => {
        return await getNextRmaNumber(tx, STRESS_YEAR);
      })
    );

    const results = await Promise.all(promises);

    expect(results).toHaveLength(CONCURRENT_REQUESTS);
    const uniqueSet = new Set(results);
    expect(uniqueSet.size).toBe(CONCURRENT_REQUESTS);

    const sequenceNumbers = results
      .map((rma) => parseRmaNumber(rma).sequence)
      .sort((a, b) => a - b);

    expect(sequenceNumbers[0]).toBe(1);
    expect(sequenceNumbers[CONCURRENT_REQUESTS - 1]).toBe(CONCURRENT_REQUESTS);

    for (let i = 0; i < CONCURRENT_REQUESTS; i++) {
      expect(sequenceNumbers[i]).toBe(i + 1);
    }

    await client.query("DELETE FROM rma_sequences WHERE year = $1;", [STRESS_YEAR]);
  });

  it("rejects negative sequences at the database level via CHECK constraint", async () => {
    await expect(
      client.query("INSERT INTO rma_sequences (year, last_sequence) VALUES ($1, -5);", [CHECK_YEAR])
    ).rejects.toThrow(/chk_rma_sequences_non_negative|check constraint/i);
  });
});
