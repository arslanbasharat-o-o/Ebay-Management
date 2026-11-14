export type CosmeticGrade =
  | "GRADE_A"
  | "GRADE_B"
  | "GRADE_C"
  | "DEFECTIVE"
  | "UNTESTED";

export type FunctionalStatus = "PASS" | "FAIL" | "PARTIAL_FAIL" | "UNTESTED";

export type DispositionChannel =
  | "RESTOCK"
  | "RELIST"
  | "RETURN_TO_VENDOR"
  | "REPAIR"
  | "SCRAP"
  | "HOLD";
