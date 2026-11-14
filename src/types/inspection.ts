export type {
  CosmeticGrade,
  FunctionalStatus,
  DispositionChannel,
} from "@/lib/inspection/types";

export type {
  PhotoAttachmentInput,
  SubmitInspectionParams,
  InspectionSubmissionResult,
  InspectionQueueItem,
} from "@/lib/inspection/engine";

export {
  INSPECTION_LINE_ITEM_STATES,
  getInspectionLineItemState,
  isInspectionLineItemComplete,
  type InspectionLineItemState,
  type InspectionSessionCompletion,
} from "@/lib/inspection/states";
