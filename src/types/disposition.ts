export type {
  DispositionChannel,
  CosmeticGrade,
  DispositionItemInput,
  CreateDispositionProposalParams,
  ApproveDispositionParams,
  DispositionApprovalResult,
} from "@/lib/disposition/engine";

export {
  DISPOSITION_APPROVAL_STATUSES,
  DISPOSITION_ELIGIBLE_RMA_STATUSES,
  VALID_DISPOSITION_APPROVAL_TRANSITIONS,
  canTransitionDispositionApproval,
  type DispositionApprovalStatus,
} from "@/lib/disposition/states";
