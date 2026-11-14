export type {
  Carrier,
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
} from "@/lib/shipping/engine";

export {
  SHIPMENT_STATUSES,
  VALID_SHIPMENT_TRANSITIONS,
  canTransitionShipment,
  canPerformShipmentAction,
  getShipmentStatusAfterPicking,
  type ShipmentStatus,
  type ShipmentAction,
} from "@/lib/shipping/states";
