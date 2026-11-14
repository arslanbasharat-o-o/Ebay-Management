import { describe, it, expect, vi } from "vitest";
import {
  formatRmaNumber,
  parseRmaNumber,
  isValidRmaNumber,
  validateYear,
  validateSequenceNumber,
  InvalidYearError,
  InvalidSequenceError,
  InvalidRmaFormatError,
  SequenceAllocationError,
  getNextRmaNumber,
  getNextRmaNumberWithSelectForUpdate,
  getCurrentRmaSequence,
  peekNextRmaNumber,
} from "@/lib/db/sequences";

describe("F14: Gapless Sequential RMA Generator Unit Suite", () => {
  describe("formatRmaNumber", () => {
    it("formats the first RMA of 2026 with 6-digit zero padding: RMA-2026-000001", () => {
      expect(formatRmaNumber(2026, 1)).toBe("RMA-2026-000001");
    });

    it("formats intermediate and boundary sequence values accurately", () => {
      expect(formatRmaNumber(2026, 2)).toBe("RMA-2026-000002");
      expect(formatRmaNumber(2026, 42)).toBe("RMA-2026-000042");
      expect(formatRmaNumber(2026, 999)).toBe("RMA-2026-000999");
      expect(formatRmaNumber(2026, 12345)).toBe("RMA-2026-012345");
      expect(formatRmaNumber(2026, 999999)).toBe("RMA-2026-999999");
    });

    it("expands beyond 6 digits for sequence numbers >= 1,000,000 without truncation", () => {
      expect(formatRmaNumber(2026, 1000000)).toBe("RMA-2026-1000000");
      expect(formatRmaNumber(2026, 5432100)).toBe("RMA-2026-5432100");
    });

    it("formats arbitrary valid calendar years correctly", () => {
      expect(formatRmaNumber(2025, 1)).toBe("RMA-2025-000001");
      expect(formatRmaNumber(2027, 1)).toBe("RMA-2027-000001");
      expect(formatRmaNumber(2035, 777)).toBe("RMA-2035-000777");
    });

    it("rejects invalid calendar years with InvalidYearError", () => {
      expect(() => formatRmaNumber(1999, 1)).toThrow(InvalidYearError);
      expect(() => formatRmaNumber(2101, 1)).toThrow(InvalidYearError);
      expect(() => formatRmaNumber(NaN, 1)).toThrow(InvalidYearError);
      expect(() => formatRmaNumber(2026.4, 1)).toThrow(InvalidYearError);
      expect(() => formatRmaNumber(-2026, 1)).toThrow(InvalidYearError);
    });

    it("rejects non-positive or non-integer sequence numbers with InvalidSequenceError", () => {
      expect(() => formatRmaNumber(2026, 0)).toThrow(InvalidSequenceError);
      expect(() => formatRmaNumber(2026, -1)).toThrow(InvalidSequenceError);
      expect(() => formatRmaNumber(2026, NaN)).toThrow(InvalidSequenceError);
      expect(() => formatRmaNumber(2026, 1.5)).toThrow(InvalidSequenceError);
    });
  });

  describe("parseRmaNumber", () => {
    it("successfully parses valid formatted RMA numbers", () => {
      expect(parseRmaNumber("RMA-2026-000001")).toEqual({
        prefix: "RMA",
        year: 2026,
        sequence: 1,
      });

      expect(parseRmaNumber("RMA-2027-000042")).toEqual({
        prefix: "RMA",
        year: 2027,
        sequence: 42,
      });

      expect(parseRmaNumber("  RMA-2026-000100  ")).toEqual({
        prefix: "RMA",
        year: 2026,
        sequence: 100,
      });

      expect(parseRmaNumber("RMA-2026-1000000")).toEqual({
        prefix: "RMA",
        year: 2026,
        sequence: 1000000,
      });
    });

    it("throws InvalidRmaFormatError for malformed strings", () => {
      expect(() => parseRmaNumber("")).toThrow(InvalidRmaFormatError);
      expect(() => parseRmaNumber("rma-2026-000001")).toThrow(InvalidRmaFormatError);
      expect(() => parseRmaNumber("RMA_2026_000001")).toThrow(InvalidRmaFormatError);
      expect(() => parseRmaNumber("RMA-26-000001")).toThrow(InvalidRmaFormatError);
      expect(() => parseRmaNumber("RMA-2026-001")).toThrow(InvalidRmaFormatError);
      expect(() => parseRmaNumber("INV-2026-000001")).toThrow(InvalidRmaFormatError);
      expect(() => parseRmaNumber("RMA-2026-ABCDEF")).toThrow(InvalidRmaFormatError);
      // @ts-expect-error test runtime validation on null
      expect(() => parseRmaNumber(null)).toThrow(InvalidRmaFormatError);
      // @ts-expect-error test runtime validation on undefined
      expect(() => parseRmaNumber(undefined)).toThrow(InvalidRmaFormatError);
    });
  });

  describe("isValidRmaNumber", () => {
    it("returns true for strictly valid formats", () => {
      expect(isValidRmaNumber("RMA-2026-000001")).toBe(true);
      expect(isValidRmaNumber("RMA-2027-000042")).toBe(true);
      expect(isValidRmaNumber("RMA-2030-999999")).toBe(true);
      expect(isValidRmaNumber("RMA-2026-1000000")).toBe(true);
    });

    it("returns false for invalid formats", () => {
      expect(isValidRmaNumber("")).toBe(false);
      expect(isValidRmaNumber("RMA-26-000001")).toBe(false);
      expect(isValidRmaNumber("RMA-2026-1")).toBe(false);
      expect(isValidRmaNumber("RMA-2026-00001")).toBe(false);
      expect(isValidRmaNumber("PO-2026-000001")).toBe(false);
      expect(isValidRmaNumber("invalid-text")).toBe(false);
    });
  });

  describe("validateYear and validateSequenceNumber", () => {
    it("validates year within 2000-2100", () => {
      expect(validateYear(2026)).toBe(2026);
      expect(() => validateYear(1998)).toThrow(InvalidYearError);
    });

    it("validates sequence >= 1", () => {
      expect(validateSequenceNumber(1)).toBe(1);
      expect(validateSequenceNumber(500)).toBe(500);
      expect(() => validateSequenceNumber(0)).toThrow(InvalidSequenceError);
      expect(() => validateSequenceNumber(-5)).toThrow(InvalidSequenceError);
    });
  });

  describe("getNextRmaNumber with Mocked Transaction", () => {
    it("calls tx.insert with atomic onConflictDoUpdate and formats sequence correctly", async () => {
      const mockTx = {
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockReturnValue({
            onConflictDoUpdate: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([{ lastSequence: 42 }]),
            }),
          }),
        }),
      } as unknown as any;

      const result = await getNextRmaNumber(mockTx, 2026);
      expect(result).toBe("RMA-2026-000042");
      expect(mockTx.insert).toHaveBeenCalledTimes(1);
    });

    it("throws SequenceAllocationError if database returns empty row", async () => {
      const mockTx = {
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockReturnValue({
            onConflictDoUpdate: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      } as unknown as any;

      await expect(getNextRmaNumber(mockTx, 2026)).rejects.toThrow(SequenceAllocationError);
    });

    it("falls back to UTC year if year parameter is not provided", async () => {
      const mockTx = {
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockReturnValue({
            onConflictDoUpdate: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([{ lastSequence: 1 }]),
            }),
          }),
        }),
      } as unknown as any;

      const result = await getNextRmaNumber(mockTx);
      const currentUtcYear = new Date().getUTCFullYear();
      expect(result).toBe(`RMA-${currentUtcYear}-000001`);
    });
  });

  describe("getNextRmaNumberWithSelectForUpdate with Mocked Transaction", () => {
    it("locks row and increments sequence", async () => {
      const mockTx = {
        insert: vi.fn().mockReturnValue({
          values: vi.fn().mockReturnValue({
            onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
          }),
        }),
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              for: vi.fn().mockResolvedValue([{ lastSequence: 5 }]),
            }),
          }),
        }),
        update: vi.fn().mockReturnValue({
          set: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue(undefined),
          }),
        }),
      } as unknown as any;

      const result = await getNextRmaNumberWithSelectForUpdate(mockTx, 2026);
      expect(result).toBe("RMA-2026-000006");
    });
  });

  describe("getCurrentRmaSequence and peekNextRmaNumber", () => {
    it("queries current sequence without advancing", async () => {
      const mockDb = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([{ lastSequence: 9 }]),
            }),
          }),
        }),
      } as unknown as any;

      const seq = await getCurrentRmaSequence(mockDb, 2026);
      expect(seq).toBe(9);
    });

    it("peeks next RMA number without advancing", async () => {
      const mockDb = {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([{ lastSequence: 9 }]),
            }),
          }),
        }),
      } as unknown as any;

      const peeked = await peekNextRmaNumber(mockDb, 2026);
      expect(peeked).toBe("RMA-2026-000010");
    });
  });
});
