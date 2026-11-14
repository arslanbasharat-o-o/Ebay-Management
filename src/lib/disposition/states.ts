import type { RmaStatus } from "@/lib/rma/states";

export const DISPOSITION_APPROVAL_STATUSES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
] as const;

export type DispositionApprovalStatus =
  (typeof DISPOSITION_APPROVAL_STATUSES)[number];

export const DISPOSITION_ELIGIBLE_RMA_STATUSES: readonly RmaStatus[] = [
  "RECEIVED",
  "INSPECTION_IN_PROGRESS",
  "AWAITING_DISPOSITION_APPROVAL",
  "APPROVED_FOR_PROCESSING",
  "PROCESSING",
];

export const VALID_DISPOSITION_APPROVAL_TRANSITIONS: Record<
  DispositionApprovalStatus,
  readonly DispositionApprovalStatus[]
> = {
  PENDING: ["APPROVED", "REJECTED"],
  APPROVED: [],
  REJECTED: [],
};

export function canTransitionDispositionApproval(
  currentStatus: DispositionApprovalStatus,
  targetStatus: DispositionApprovalStatus
): boolean {
  return VALID_DISPOSITION_APPROVAL_TRANSITIONS[currentStatus].includes(
    targetStatus
  );
}
