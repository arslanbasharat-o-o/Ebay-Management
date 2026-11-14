import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "pg";
import { db } from "@/lib/db";
import {
  getNextRmaNumber,
  getNextRmaNumberWithSelectForUpdate,
  getCurrentRmaSequence,
  peekNextRmaNumber,
  formatRmaNumber,
  parseRmaNumber,
  isValidRmaNumber,
  InvalidYearError,
  InvalidSequenceError,
  InvalidRmaFormatError,
} from "@/lib/db/sequences";

describe("Adversarial Stress Test: F14 Sequential RMA Generator", () => {
  let client: Client;
  const TEST_YEARS = [2040, 2041, 2042, 2043, 2044, 2045];

  beforeAll(async () => {
    client = new Client({
      connectionString:
        process.env.DATABASE_URL ||
        "postgresql://txparts_admin:txparts_secure_pass@localhost:5432/txparts_db",
    });
    await client.connect();
    await client.query("DELETE FROM rma_sequences WHERE year = ANY($1::int[]);", [TEST_YEARS]);
  });

  afterAll(async () => {
    if (client) {
      await client.query("DELETE FROM rma_sequences WHERE year = ANY($1::int[]);", [TEST_YEARS]);
      await client.end();
    }
  });

  // ============================================================================
  // STRESS TEST 1: 100 CONCURRENT TRANSACTIONS (Zero duplicates, zero gaps)
  // ============================================================================
  it("survives 100 concurrent requests with ZERO duplicates, ZERO gaps, and ZERO deadlocks", async () => {
    const targetYear = 2040;
    const TOTAL_REQUESTS = 100;

    const promises = Array.from({ length: TOTAL_REQUESTS }, async (_, i) => {
      return await db.transaction(async (tx) => {
        // Add artificial jitter (0-20ms) to maximize thread contention
        if (i % 3 === 0) {
          await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 20)));
        }
        return await getNextRmaNumber(tx, targetYear);
      });
    });

    const results = await Promise.all(promises);

    expect(results).toHaveLength(TOTAL_REQUESTS);

    const uniqueSet = new Set(results);
    expect(uniqueSet.size).toBe(TOTAL_REQUESTS);

    const sequences = results
      .map((rma) => parseRmaNumber(rma).sequence)
      .sort((a, b) => a - b);

    expect(sequences[0]).toBe(1);
    expect(sequences[TOTAL_REQUESTS - 1]).toBe(TOTAL_REQUESTS);

    for (let idx = 0; idx < TOTAL_REQUESTS; idx++) {
      expect(sequences[idx]).toBe(idx + 1);
    }
  }, 30000);

  // ============================================================================
  // STRESS TEST 2: INTERLEAVED ROLLBACKS GAPLESS INVARIANT
  // 60 transactions: 30 randomly abort, 30 succeed.
  // The 30 successful transactions MUST produce sequences exactly 1..30!
  // ============================================================================
  it("enforces strict gapless invariant when 50% of concurrent transactions abort/rollback", async () => {
    const targetYear = 2041;
    const NUM_TRANSACTIONS = 60;
    const shouldFail = Array.from({ length: NUM_TRANSACTIONS }, (_, idx) => idx % 2 === 0);

    const successfulAllocations: string[] = [];
    const abortedErrors: string[] = [];

    const tasks = shouldFail.map(async (fail, idx) => {
      try {
        await db.transaction(async (tx) => {
          const num = await getNextRmaNumber(tx, targetYear);
          // Add random jitter
          await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 15)));
          if (fail) {
            throw new Error(`Intentional Rollback for task ${idx}`);
          }
          successfulAllocations.push(num);
          return num;
        });
      } catch (err: any) {
        abortedErrors.push(err.message);
      }
    });

    await Promise.all(tasks);

    const expectedCommitted = NUM_TRANSACTIONS / 2;
    expect(successfulAllocations).toHaveLength(expectedCommitted);
    expect(abortedErrors).toHaveLength(expectedCommitted);

    const committedSequences = successfulAllocations
      .map((rma) => parseRmaNumber(rma).sequence)
      .sort((a, b) => a - b);

    // Assert strictly gapless 1..30
    expect(committedSequences[0]).toBe(1);
    expect(committedSequences[expectedCommitted - 1]).toBe(expectedCommitted);
    for (let i = 0; i < expectedCommitted; i++) {
      expect(committedSequences[i]).toBe(i + 1);
    }

    // Verify DB counter matches exact committed count
    const currentCounter = await getCurrentRmaSequence(db, targetYear);
    expect(currentCounter).toBe(expectedCommitted);
  }, 30000);

  // ============================================================================
  // STRESS TEST 3: YEAR ROLLOVER PARTITION ISOLATION UNDER CONCURRENCY
  // Interleaved concurrent requests across multiple years (2042, 2043, 2044)
  // Verify complete partition isolation: no year counter affects another year
  // ============================================================================
  it("enforces complete partition isolation across concurrent multi-year allocations", async () => {
    const years = [2042, 2043, 2044];
    const COUNT_PER_YEAR = 25;

    const allTasks: Array<Promise<{ year: number; rma: string }>> = [];

    for (const year of years) {
      for (let i = 0; i < COUNT_PER_YEAR; i++) {
        allTasks.push(
          db.transaction(async (tx) => {
            const rma = await getNextRmaNumber(tx, year);
            return { year, rma };
          })
        );
      }
    }

    // Shuffle task order to maximize inter-year interleaving
    allTasks.sort(() => Math.random() - 0.5);

    const results = await Promise.all(allTasks);

    for (const year of years) {
      const yearResults = results.filter((r) => r.year === year).map((r) => r.rma);
      expect(yearResults).toHaveLength(COUNT_PER_YEAR);

      const seqs = yearResults.map((rma) => parseRmaNumber(rma).sequence).sort((a, b) => a - b);

      expect(seqs[0]).toBe(1);
      expect(seqs[COUNT_PER_YEAR - 1]).toBe(COUNT_PER_YEAR);
      for (let i = 0; i < COUNT_PER_YEAR; i++) {
        expect(seqs[i]).toBe(i + 1);
      }
    }
  }, 30000);

  // ============================================================================
  // STRESS TEST 4: getNextRmaNumberWithSelectForUpdate CONCURRENCY
  // Test fallback implementation under 30 concurrent transactions
  // ============================================================================
  it("getNextRmaNumberWithSelectForUpdate produces gapless sequence under concurrency", async () => {
    const targetYear = 2045;
    const COUNT = 30;

    const promises = Array.from({ length: COUNT }, async () => {
      return await db.transaction(async (tx) => {
        return await getNextRmaNumberWithSelectForUpdate(tx, targetYear);
      });
    });

    const results = await Promise.all(promises);
    expect(results).toHaveLength(COUNT);

    const uniqueSet = new Set(results);
    expect(uniqueSet.size).toBe(COUNT);

    const seqs = results.map((rma) => parseRmaNumber(rma).sequence).sort((a, b) => a - b);
    for (let i = 0; i < COUNT; i++) {
      expect(seqs[i]).toBe(i + 1);
    }
  }, 30000);

  // ============================================================================
  // STRESS TEST 5: ADVERSARIAL FORMAT VALIDATION & FUZZING
  // ============================================================================
  describe("Adversarial Format Validation and Rejection", () => {
    it("rejects invalid, boundary, and injection values across format/parse functions", () => {
      const invalidRmaStrings = [
        "",
        "   ",
        "RMA-2026",
        "RMA-2026-",
        "RMA-2026-0",
        "RMA-2026-00001", // 5 digits
        "RMA-2026-000000", // sequence 0
        "RMA-2026--00001", // negative
        "RMA-1999-000001", // year < 2000
        "RMA-2101-000001", // year > 2100
        "rma-2026-000001", // lowercase prefix
        "RMA 2026 000001", // spaces instead of hyphens
        "RMA_2026_000001", // underscores
        "RMA-2026\n-000001", // newline injection inside string
        "RMA-2026-000001; DROP TABLE rma_sequences;--", // SQL injection
        "RMA-2026-000001<script>alert(1)</script>", // XSS injection
        "RMA-2026-000001.0", // float sequence
        "RMA-2026-1e6", // scientific notation
        "RMA-2026-000001\x00", // null byte
        "RMA-2026-ABCDEF", // non-numeric sequence
        "PO-2026-000001", // invalid prefix
        "RET-2026-000001", // invalid prefix
      ];

      for (const invalid of invalidRmaStrings) {
        expect(isValidRmaNumber(invalid), `Expected isValidRmaNumber("${invalid}") to be false`).toBe(false);
        expect(
          () => parseRmaNumber(invalid),
          `Expected parseRmaNumber("${invalid}") to throw`
        ).toThrow();
      }
    });

    it("correctly handles large sequence expansions up to 10M", () => {
      const formatted = formatRmaNumber(2026, 10000000);
      expect(formatted).toBe("RMA-2026-10000000");
      expect(isValidRmaNumber(formatted)).toBe(true);

      const parsed = parseRmaNumber(formatted);
      expect(parsed.sequence).toBe(10000000);
      expect(parsed.year).toBe(2026);
    });

    it("verifies peekNextRmaNumber does not mutate the sequence", async () => {
      const year = 2040; // current count is 100 from test 1
      const peek1 = await peekNextRmaNumber(db, year);
      expect(peek1).toBe("RMA-2040-000101");

      const peek2 = await peekNextRmaNumber(db, year);
      expect(peek2).toBe("RMA-2040-000101");

      const current = await getCurrentRmaSequence(db, year);
      expect(current).toBe(100);
    });

    it("handles initial brand-new year creation under simultaneous concurrent requests", async () => {
      const NEW_YEAR = 2050;
      await client.query("DELETE FROM rma_sequences WHERE year = $1;", [NEW_YEAR]);

      const CONCURRENT = 20;
      const tasks = Array.from({ length: CONCURRENT }, () =>
        db.transaction((tx) => getNextRmaNumber(tx, NEW_YEAR))
      );

      const results = await Promise.all(tasks);
      expect(results).toHaveLength(CONCURRENT);
      const unique = new Set(results);
      expect(unique.size).toBe(CONCURRENT);

      const seqs = results.map((r) => parseRmaNumber(r).sequence).sort((a, b) => a - b);
      expect(seqs[0]).toBe(1);
      expect(seqs[CONCURRENT - 1]).toBe(CONCURRENT);

      await client.query("DELETE FROM rma_sequences WHERE year = $1;", [NEW_YEAR]);
    });

    it("guarantees zero gap when the very first transaction for a new year rolls back", async () => {
      const ROLLBACK_YEAR = 2051;
      await client.query("DELETE FROM rma_sequences WHERE year = $1;", [ROLLBACK_YEAR]);

      // Tx 1: allocates 1, then rolls back
      try {
        await db.transaction(async (tx) => {
          const first = await getNextRmaNumber(tx, ROLLBACK_YEAR);
          expect(first).toBe("RMA-2051-000001");
          throw new Error("Rollback first allocation in new year");
        });
      } catch (err: any) {
        expect(err.message).toContain("Rollback first allocation");
      }

      // Tx 2: next transaction must receive 000001 (gapless)
      const nextRma = await db.transaction(async (tx) => getNextRmaNumber(tx, ROLLBACK_YEAR));
      expect(nextRma).toBe("RMA-2051-000001");

      await client.query("DELETE FROM rma_sequences WHERE year = $1;", [ROLLBACK_YEAR]);
    });

    it("correctly allocates multiple consecutive numbers within the same transaction", async () => {
      const BATCH_YEAR = 2052;
      await client.query("DELETE FROM rma_sequences WHERE year = $1;", [BATCH_YEAR]);

      const batch = await db.transaction(async (tx) => {
        const rma1 = await getNextRmaNumber(tx, BATCH_YEAR);
        const rma2 = await getNextRmaNumber(tx, BATCH_YEAR);
        const rma3 = await getNextRmaNumber(tx, BATCH_YEAR);
        return [rma1, rma2, rma3];
      });

      expect(batch).toEqual([
        "RMA-2052-000001",
        "RMA-2052-000002",
        "RMA-2052-000003",
      ]);

      const count = await getCurrentRmaSequence(db, BATCH_YEAR);
      expect(count).toBe(3);

      await client.query("DELETE FROM rma_sequences WHERE year = $1;", [BATCH_YEAR]);
    });

    it("verifies year check constraints at the PostgreSQL database level", async () => {
      // Rejects year < 2000
      await expect(
        client.query("INSERT INTO rma_sequences (year, last_sequence) VALUES (1999, 1);")
      ).rejects.toThrow(/chk_rma_sequences_year_range|check constraint/i);

      // Rejects year > 2100
      await expect(
        client.query("INSERT INTO rma_sequences (year, last_sequence) VALUES (2101, 1);")
      ).rejects.toThrow(/chk_rma_sequences_year_range|check constraint/i);
    });
  });
});
