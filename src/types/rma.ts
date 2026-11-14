export type {
  RmaStatus,
  RmaPriority,
  Carrier,
  CreateRmaInput,
  CreateRmaLineItemInput,
} from "@/lib/rma/intake";

export {
  RMA_STATUSES,
  TERMINAL_RMA_STATUSES,
  VALID_RMA_TRANSITIONS,
  canTransitionRmaStatus,
  getValidNextStatuses,
  isTerminalRmaStatus,
} from "@/lib/rma/states";
