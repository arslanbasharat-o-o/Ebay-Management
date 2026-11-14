import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { Client } from "pg";
import { getRequiredEnv } from "../src/lib/config/env";
import { assertIsolatedTestEnvironment } from "./assert-test-environment.mjs";

async function main() {
  const testEnvPath = path.resolve(process.cwd(), ".env.test");
  if (existsSync(testEnvPath)) {
    process.loadEnvFile(testEnvPath);
  }

  assertIsolatedTestEnvironment();

  const testDatabaseUrl = getRequiredEnv("TEST_DATABASE_URL");
  process.env.DATABASE_URL = testDatabaseUrl;
  const [{ db, pool }, sequenceModule] = await Promise.all([
    import("../src/lib/db"),
    import("../src/lib/db/sequences"),
  ]);
  const {
    getNextRmaNumber,
    getNextRmaNumberWithSelectForUpdate,
    getCurrentRmaSequence,
    parseRmaNumber,
    isValidRmaNumber,
    formatRmaNumber,
    InvalidYearError,
    InvalidSequenceError,
    InvalidRmaFormatError,
  } = sequenceModule;

  console.log("================================================================================");
  console.log("CHALLENGER M2-FIX-1: EMPIRICAL ADVERSARIAL STRESS TEST SUITE");
  console.log("================================================================================");

  const client = new Client({ connectionString: testDatabaseUrl });
  await client.connect();

  const TEST_YEARS = [2080, 2081, 2082, 2083, 2084, 2085, 2086];

  try {
    // 0. Clean test partitions
    await client.query("DELETE FROM rma_sequences WHERE year = ANY($1::int[]);", [TEST_YEARS]);

    // -------------------------------------------------------------------------
    // TEST 1: CONCURRENCY STRESS (120 CONCURRENT TRANSACTIONS)
    // -------------------------------------------------------------------------
    console.log("\n[TEST 1] Concurrency Stress: 120 concurrent allocations on year 2080...");
    const YEAR_1 = 2080;
    const CONCURRENT_COUNT = 120;
    const t1Start = Date.now();

    const t1Promises = Array.from({ length: CONCURRENT_COUNT }, async (_, i) => {
      return await db.transaction(async (tx) => {
        if (i % 3 === 0) {
          await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 15)));
        }
        return await getNextRmaNumber(tx, YEAR_1);
      });
    });

    const t1Results = await Promise.all(t1Promises);
    const t1Elapsed = Date.now() - t1Start;

    if (t1Results.length !== CONCURRENT_COUNT) {
      throw new Error(`Expected ${CONCURRENT_COUNT} results, got ${t1Results.length}`);
    }
    const t1Unique = new Set(t1Results);
    if (t1Unique.size !== CONCURRENT_COUNT) {
      throw new Error(`DUPLICATE DETECTED! Expected ${CONCURRENT_COUNT} unique RMA numbers, got ${t1Unique.size}`);
    }
    const t1Seqs = t1Results.map((r) => parseRmaNumber(r).sequence).sort((a, b) => a - b);
    for (let i = 0; i < CONCURRENT_COUNT; i++) {
      if (t1Seqs[i] !== i + 1) {
        throw new Error(`GAP DETECTED at index ${i}: expected ${i + 1}, got ${t1Seqs[i]}`);
      }
    }
    const t1DbCounter = await getCurrentRmaSequence(db, YEAR_1);
    if (t1DbCounter !== CONCURRENT_COUNT) {
      throw new Error(`DB counter mismatch: expected ${CONCURRENT_COUNT}, got ${t1DbCounter}`);
    }
    console.log(`  -> PASS: 120 allocations completed in ${t1Elapsed}ms. Zero duplicates, zero gaps (1..120).`);

    // -------------------------------------------------------------------------
    // TEST 2: INTERLEAVED ROLLBACKS (100 TRANSACTIONS, 50% ABORT RATE)
    // -------------------------------------------------------------------------
    console.log("\n[TEST 2] Interleaved Rollbacks: 100 concurrent transactions, 50% abort rate on year 2081...");
    const YEAR_2 = 2081;
    const ROLLBACK_TOTAL = 100;
    const shouldFail = Array.from({ length: ROLLBACK_TOTAL }, (_, idx) => idx % 2 === 0);
    const committedList: string[] = [];
    const abortedList: string[] = [];
    const t2Start = Date.now();

    const t2Promises = shouldFail.map(async (fail, idx) => {
      try {
        await db.transaction(async (tx) => {
          const num = await getNextRmaNumber(tx, YEAR_2);
          if (idx % 2 === 0) {
            await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 10)));
          }
          if (fail) {
            throw new Error(`Intentional Rollback for worker ${idx}`);
          }
          committedList.push(num);
          return num;
        });
      } catch (err: any) {
        abortedList.push(err.message);
      }
    });

    await Promise.all(t2Promises);
    const t2Elapsed = Date.now() - t2Start;

    if (committedList.length !== 50) {
      throw new Error(`Expected 50 committed, got ${committedList.length}`);
    }
    if (abortedList.length !== 50) {
      throw new Error(`Expected 50 aborted, got ${abortedList.length}`);
    }
    const t2Seqs = committedList.map((r) => parseRmaNumber(r).sequence).sort((a, b) => a - b);
    for (let i = 0; i < 50; i++) {
      if (t2Seqs[i] !== i + 1) {
        throw new Error(`GAP DETECTED under rollback at index ${i}: expected ${i + 1}, got ${t2Seqs[i]}`);
      }
    }
    const t2DbCounter = await getCurrentRmaSequence(db, YEAR_2);
    if (t2DbCounter !== 50) {
      throw new Error(`DB counter mismatch under rollbacks: expected 50, got ${t2DbCounter}`);
    }
    console.log(`  -> PASS: 50 aborts / 50 commits completed in ${t2Elapsed}ms. Strict gapless 1..50 preserved.`);

    // -------------------------------------------------------------------------
    // TEST 3: MULTI-YEAR PARTITION ISOLATION (2082, 2083, 2084, 2085)
    // -------------------------------------------------------------------------
    console.log("\n[TEST 3] Multi-Year Partition Isolation across 4 calendar years (2082-2085)...");
    const multiYears = [2082, 2083, 2084, 2085];
    const PER_YEAR_COMMITTED = 35;
    const t3Start = Date.now();

    const t3Tasks: Array<Promise<{ year: number; rma: string; aborted: boolean }>> = [];

    for (const yr of multiYears) {
      for (let i = 0; i < PER_YEAR_COMMITTED; i++) {
        t3Tasks.push(
          db.transaction(async (tx) => {
            const rma = await getNextRmaNumber(tx, yr);
            return { year: yr, rma, aborted: false };
          })
        );
      }
      // Inject 10 rollbacks in 2082 and 2084
      if (yr === 2082 || yr === 2084) {
        for (let i = 0; i < 10; i++) {
          t3Tasks.push(
            db
              .transaction(async (tx) => {
                await getNextRmaNumber(tx, yr);
                throw new Error(`Rollback ${yr}-${i}`);
              })
              .then(() => {
                throw new Error("Should have rolled back");
              })
              .catch(() => {
                return { year: yr, rma: "ABORTED", aborted: true };
              })
          );
        }
      }
    }

    t3Tasks.sort(() => Math.random() - 0.5);
    const t3Results = await Promise.all(t3Tasks);
    const t3Elapsed = Date.now() - t3Start;

    for (const yr of multiYears) {
      const yrCommitted = t3Results
        .filter((r) => r.year === yr && !r.aborted)
        .map((r) => r.rma);

      if (yrCommitted.length !== PER_YEAR_COMMITTED) {
        throw new Error(`Year ${yr}: expected ${PER_YEAR_COMMITTED} committed, got ${yrCommitted.length}`);
      }
      const seqs = yrCommitted.map((r) => parseRmaNumber(r).sequence).sort((a, b) => a - b);
      for (let i = 0; i < PER_YEAR_COMMITTED; i++) {
        if (seqs[i] !== i + 1) {
          throw new Error(`Year ${yr}: GAP DETECTED at index ${i}: expected ${i + 1}, got ${seqs[i]}`);
        }
      }
      const cnt = await getCurrentRmaSequence(db, yr);
      if (cnt !== PER_YEAR_COMMITTED) {
        throw new Error(`Year ${yr}: DB counter mismatch: expected ${PER_YEAR_COMMITTED}, got ${cnt}`);
      }
      console.log(`  -> Year ${yr}: 35 committed, strictly gapless 1..35, counter = ${cnt}.`);
    }
    console.log(`  -> PASS: Multi-year partition isolation verified in ${t3Elapsed}ms.`);

    // -------------------------------------------------------------------------
    // TEST 4: SELECT ... FOR UPDATE FALLBACK MECHANISM CONCURRENCY
    // -------------------------------------------------------------------------
    console.log("\n[TEST 4] Fallback getNextRmaNumberWithSelectForUpdate under 30 concurrent transactions on year 2086...");
    const YEAR_4 = 2086;
    const FALLBACK_COUNT = 30;
    const t4Promises = Array.from({ length: FALLBACK_COUNT }, async () => {
      return await db.transaction(async (tx) => {
        return await getNextRmaNumberWithSelectForUpdate(tx, YEAR_4);
      });
    });
    const t4Results = await Promise.all(t4Promises);
    const t4Unique = new Set(t4Results);
    if (t4Unique.size !== FALLBACK_COUNT) {
      throw new Error(`Fallback duplicate detected: ${t4Unique.size} vs ${FALLBACK_COUNT}`);
    }
    const t4Seqs = t4Results.map((r) => parseRmaNumber(r).sequence).sort((a, b) => a - b);
    for (let i = 0; i < FALLBACK_COUNT; i++) {
      if (t4Seqs[i] !== i + 1) {
        throw new Error(`Fallback GAP at ${i}: expected ${i + 1}, got ${t4Seqs[i]}`);
      }
    }
    console.log(`  -> PASS: SELECT FOR UPDATE fallback successfully serialized 30 concurrent transactions.`);

    // -------------------------------------------------------------------------
    // TEST 5: ADVERSARIAL VALIDATION & INJECTION RESISTANCE
    // -------------------------------------------------------------------------
    console.log("\n[TEST 5] Adversarial input validation, boundary tests, and injection resistance...");
    const invalidInputs = [
      "",
      "RMA-2026",
      "RMA-2026-0",
      "RMA-2026-00001",
      "RMA-1999-000001",
      "RMA-2101-000001",
      "RMA-2026-000001; DROP TABLE rma_sequences;--",
      "RMA-2026-000001<script>alert(1)</script>",
      "PO-2026-000001",
    ];
    for (const inp of invalidInputs) {
      if (isValidRmaNumber(inp)) {
        throw new Error(`Expected isValidRmaNumber("${inp}") to be false`);
      }
    }
    console.log(`  -> PASS: All ${invalidInputs.length} adversarial inputs rejected.`);

    console.log("\n================================================================================");
    console.log("ALL 5 EMPIRICAL ADVERSARIAL TESTS PASSED WITH 100% SUCCESS RATE!");
    console.log("================================================================================");
  } finally {
    await client.query("DELETE FROM rma_sequences WHERE year = ANY($1::int[]);", [TEST_YEARS]);
    await client.end();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("ADVERSARIAL STRESS TEST FAILED:", err);
  process.exit(1);
});
