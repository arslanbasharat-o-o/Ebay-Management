// Domain Types Namespaces
export * as RmaTypes from "./rma";
export * as ReceivingTypes from "./receiving";
export * as InspectionTypes from "./inspection";
export * as DispositionTypes from "./disposition";
export * as InventoryTypes from "./inventory";
export * as ShippingTypes from "./shipping";
export * as RbacTypes from "./rbac";

// Non-colliding Direct Exports
// RMA
export type {
  RmaStatus,
  RmaPriority,
  CreateRmaInput,
  CreateRmaLineItemInput,
} from "./rma";
export {
  RMA_STATUSES,
  TERMINAL_RMA_STATUSES,
  VALID_RMA_TRANSITIONS,
  canTransitionRmaStatus,
  getValidNextStatuses,
  isTerminalRmaStatus,
} from "./rma";
export type { Carrier as RmaCarrier } from "./rma";

// Receiving
export type {
  PackageCondition,
  DiscrepancyType,
  SerializedUnitIntakeInput,
  ReceivedLineItemInput,
  ConfirmPhysicalReceivingParams,
  PhysicalReceivingResult,
} from "./receiving";
export {
  DELIVERED_AWAITING_RECEIPT_STATUS,
  PHYSICAL_RECEIPT_SOURCE_STATUSES,
  RECEIVING_CLOSED_RMA_STATUSES,
  RECEIVING_QUEUE_STATUSES,
  RECEIVING_DOCK_QUEUE_STATUSES,
  RECEIVING_CLOSED_REASON_PREFIX,
  isReceivingClosureEvent,
  type ReceivingClosureHistory,
} from "./receiving";
export type { Carrier as ReceivingCarrier, PhotoAttachmentInput as ReceivingPhotoAttachmentInput } from "./receiving";

// Inspection
export type {
  CosmeticGrade,
  FunctionalStatus,
  DispositionChannel,
  SubmitInspectionParams,
  InspectionSubmissionResult,
  InspectionQueueItem,
} from "./inspection";
export {
  INSPECTION_LINE_ITEM_STATES,
  getInspectionLineItemState,
  isInspectionLineItemComplete,
  type InspectionLineItemState,
  type InspectionSessionCompletion,
} from "./inspection";
export type { PhotoAttachmentInput as InspectionPhotoAttachmentInput } from "./inspection";

// Disposition
export type {
  DispositionItemInput,
  CreateDispositionProposalParams,
  ApproveDispositionParams,
  DispositionApprovalResult,
} from "./disposition";
export {
  DISPOSITION_APPROVAL_STATUSES,
  DISPOSITION_ELIGIBLE_RMA_STATUSES,
  VALID_DISPOSITION_APPROVAL_TRANSITIONS,
  canTransitionDispositionApproval,
  type DispositionApprovalStatus,
} from "./disposition";

// Inventory
export type {
  InventoryState,
  MovementType,
  SourceReferenceType,
  ExecuteMovementParams,
  InventoryMovementRecord,
} from "./inventory";
export {
  INVENTORY_STATES,
  MOVEMENT_TYPES,
  MOVEMENT_REFERENCE_TYPES,
  SERIALIZED_UNIT_TRANSITIONS,
} from "./inventory";

// Shipping
export type {
  ShippingAddress,
  CreateShipmentItemInput,
  CreateShipmentParams,
  VerifyPickItemParams,
  PickResult,
  ConfirmPackingParams,
  ConfirmDispatchParams,
  CancelShipmentParams,
  ShipmentWithItems,
  ShippingError,
} from "./shipping";
export {
  SHIPMENT_STATUSES,
  VALID_SHIPMENT_TRANSITIONS,
  canTransitionShipment,
  canPerformShipmentAction,
  getShipmentStatusAfterPicking,
  type ShipmentStatus,
  type ShipmentAction,
} from "./shipping";
export type { Carrier as ShippingCarrier } from "./shipping";

// RBAC
export type {
  Role,
  Permission,
  UserSessionContext,
} from "./rbac";
export {
  ROLES,
  PERMISSIONS,
} from "./rbac";
