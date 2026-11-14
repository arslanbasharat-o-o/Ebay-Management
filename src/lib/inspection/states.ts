export const INSPECTION_LINE_ITEM_STATES = ["PENDING", "COMPLETED"] as const;

export type InspectionLineItemState = (typeof INSPECTION_LINE_ITEM_STATES)[number];

export type InspectionSessionCompletion = {
  completedAt: Date | null;
};

export function getInspectionLineItemState(
  sessions: readonly InspectionSessionCompletion[]
): InspectionLineItemState {
  return sessions.some((session) => session.completedAt !== null)
    ? "COMPLETED"
    : "PENDING";
}

export function isInspectionLineItemComplete(
  sessions: readonly InspectionSessionCompletion[]
): boolean {
  return getInspectionLineItemState(sessions) === "COMPLETED";
}
