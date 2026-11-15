export const INVENTORY_STATES = [
  "AVAILABLE",
  "QUARANTINE",
  "RESERVED_FOR_LISTING",
  "RESERVED_FOR_SHIPMENT",
  "REPAIR_HOLD",
  "VENDOR_RETURN_PENDING",
  "SCRAP_PENDING",
  "SCRAPPED",
  "SHIPPED",
  "REMOVED",
] as const;

export type InventoryState = (typeof INVENTORY_STATES)[number];

export const MOVEMENT_TYPES = [
  "RECEIVING_INTO_QUARANTINE",
  "QUARANTINE_TO_INSPECTION",
  "RESTOCK_AVAILABLE",
  "RELIST_RESERVED",
  "RTV_TRANSFER",
  "REPAIR_TRANSFER",
  "SCRAP_TRANSFER",
  "HOLD_TRANSFER",
  "SHIPMENT_RESERVATION",
  "SHIPMENT_PICK",
  "SHIPMENT_DISPATCH",
  "SHIPMENT_CANCEL_RELEASE",
  "MANUAL_RECEIPT",
  "CYCLE_COUNT_ADJUSTMENT",
] as const;

export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const MOVEMENT_REFERENCE_TYPES = [
  "RMA_RECEIVING",
  "DISPOSITION",
  "SHIPMENT",
  "CYCLE_COUNT_ADJUSTMENT",
  "VENDOR_RETURN",
  "MANUAL_STOCK_RECEIPT",
] as const;

export type SourceReferenceType = (typeof MOVEMENT_REFERENCE_TYPES)[number];

export type InventoryStateTransition = {
  from: InventoryState | null;
  to: InventoryState;
};

/**
 * State changes each ledger movement type is allowed to make. CYCLE_COUNT_ADJUSTMENT
 * normally preserves the inventory state and may relocate a balance. A
 * controlled admin cleanup may move test stock to REMOVED so it leaves active
 * balances while keeping the correction in the immutable ledger.
 */
export const INVENTORY_MOVEMENT_TRANSITIONS: Record<
  MovementType,
  readonly InventoryStateTransition[]
> = {
  RECEIVING_INTO_QUARANTINE: [{ from: null, to: "QUARANTINE" }],
  QUARANTINE_TO_INSPECTION: [{ from: "QUARANTINE", to: "QUARANTINE" }],
  RESTOCK_AVAILABLE: [
    { from: "QUARANTINE", to: "AVAILABLE" },
    { from: "RESERVED_FOR_LISTING", to: "AVAILABLE" },
    { from: "REPAIR_HOLD", to: "AVAILABLE" },
  ],
  RELIST_RESERVED: [{ from: "QUARANTINE", to: "RESERVED_FOR_LISTING" }],
  RTV_TRANSFER: [
    { from: "QUARANTINE", to: "VENDOR_RETURN_PENDING" },
    { from: "VENDOR_RETURN_PENDING", to: "SHIPPED" },
    { from: "VENDOR_RETURN_PENDING", to: "QUARANTINE" },
  ],
  REPAIR_TRANSFER: [
    { from: "QUARANTINE", to: "REPAIR_HOLD" },
    { from: "REPAIR_HOLD", to: "QUARANTINE" },
    { from: "REPAIR_HOLD", to: "SCRAP_PENDING" },
  ],
  SCRAP_TRANSFER: [
    { from: "QUARANTINE", to: "SCRAP_PENDING" },
    { from: "REPAIR_HOLD", to: "SCRAP_PENDING" },
    { from: "SCRAP_PENDING", to: "SCRAPPED" },
    { from: "SCRAP_PENDING", to: "QUARANTINE" },
  ],
  HOLD_TRANSFER: [
    { from: "QUARANTINE", to: "QUARANTINE" },
    { from: "AVAILABLE", to: "QUARANTINE" },
  ],
  SHIPMENT_RESERVATION: [
    { from: "AVAILABLE", to: "RESERVED_FOR_SHIPMENT" },
    { from: "RESERVED_FOR_LISTING", to: "RESERVED_FOR_SHIPMENT" },
  ],
  SHIPMENT_PICK: [
    { from: "RESERVED_FOR_SHIPMENT", to: "RESERVED_FOR_SHIPMENT" },
  ],
  SHIPMENT_DISPATCH: [{ from: "RESERVED_FOR_SHIPMENT", to: "SHIPPED" }],
  SHIPMENT_CANCEL_RELEASE: [
    { from: "RESERVED_FOR_SHIPMENT", to: "AVAILABLE" },
  ],
  MANUAL_RECEIPT: [{ from: null, to: "AVAILABLE" }],
  CYCLE_COUNT_ADJUSTMENT: INVENTORY_STATES.filter(
    (state) => state !== "SCRAPPED" && state !== "SHIPPED" && state !== "REMOVED"
  ).flatMap((state) => [
    { from: state, to: state },
    { from: state, to: "REMOVED" as const },
  ]),
};

/**
 * Derive serialized-unit transitions from movement contracts so both guards
 * enforce the same lifecycle graph.
 */
export const SERIALIZED_UNIT_TRANSITIONS: Record<
  InventoryState,
  readonly InventoryState[]
> = INVENTORY_STATES.reduce(
  (transitions, fromState) => {
    transitions[fromState] = [
      ...new Set(
        Object.values(INVENTORY_MOVEMENT_TRANSITIONS)
          .flat()
          .filter((transition) => transition.from === fromState)
          .map((transition) => transition.to)
      ),
    ];
    return transitions;
  },
  {} as Record<InventoryState, readonly InventoryState[]>
);

export const INVENTORY_MOVEMENT_REFERENCE_TYPES: Record<
  MovementType,
  readonly SourceReferenceType[]
> = {
  RECEIVING_INTO_QUARANTINE: ["RMA_RECEIVING"],
  QUARANTINE_TO_INSPECTION: ["RMA_RECEIVING"],
  RESTOCK_AVAILABLE: ["DISPOSITION", "CYCLE_COUNT_ADJUSTMENT"],
  RELIST_RESERVED: ["DISPOSITION"],
  RTV_TRANSFER: ["DISPOSITION", "VENDOR_RETURN"],
  REPAIR_TRANSFER: ["DISPOSITION"],
  SCRAP_TRANSFER: ["DISPOSITION"],
  HOLD_TRANSFER: ["DISPOSITION"],
  SHIPMENT_RESERVATION: ["SHIPMENT"],
  SHIPMENT_PICK: ["SHIPMENT"],
  SHIPMENT_DISPATCH: ["SHIPMENT"],
  SHIPMENT_CANCEL_RELEASE: ["SHIPMENT"],
  MANUAL_RECEIPT: ["MANUAL_STOCK_RECEIPT"],
  CYCLE_COUNT_ADJUSTMENT: ["CYCLE_COUNT_ADJUSTMENT"],
};

export function canUseInventoryMovementTransition(
  movementType: MovementType,
  fromState: InventoryState | null,
  toState: InventoryState | null
): boolean {
  if (!toState) return false;
  return INVENTORY_MOVEMENT_TRANSITIONS[movementType].some(
    (transition) => transition.from === fromState && transition.to === toState
  );
}

export function canUseInventoryMovementReference(
  movementType: MovementType,
  referenceType: SourceReferenceType
): boolean {
  return INVENTORY_MOVEMENT_REFERENCE_TYPES[movementType].includes(referenceType);
}
