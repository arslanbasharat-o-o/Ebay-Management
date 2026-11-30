import { relations } from "drizzle-orm";
import {
  users,
  userPermissionOverrides,
  sessions,
  accounts,
  twoFactorTable,
  passkeys,
  ebayAccounts,
  userEbayAccountAssignments,
  warehouseLocations,
  userWarehouseLocationAssignments,
  externalVendors,
  rmaSequences,
  rmaRecords,
  rmaTrackingEvents,
  rmaLineItems,
  rmaStatusHistory,
  physicalReceivingSessions,
  physicalReceivingItems,
  inspectionSessions,
  dispositionApprovals,
  dispositionItems,
  inventoryBalances,
  inventoryProducts,
  inventoryListings,
  inventoryMovements,
  serializedUnits,
  inventoryMovementSerializedItems,
  outboundShipments,
  shipmentTrackingEvents,
  outboundShipmentItems,
  shipmentPicks,
  attachments,
  notifications,
  supplierRefunds,
  inboundStockShipments,
  inboundStockShipmentItems,
} from "./schema";

export const usersRelations = relations(users, ({ many, one }) => ({
  sessions: many(sessions),
  permissionOverrides: many(userPermissionOverrides),
  accounts: many(accounts),
  twoFactor: one(twoFactorTable, {
    fields: [users.id],
    references: [twoFactorTable.userId],
  }),
  passkeys: many(passkeys),
  ebayAccountAssignments: many(userEbayAccountAssignments),
  locationAssignments: many(userWarehouseLocationAssignments),
  createdRmas: many(rmaRecords),
  receivingSessions: many(physicalReceivingSessions),
  inspectionSessions: many(inspectionSessions),
  dispositionApprovalsRequested: many(dispositionApprovals, { relationName: "dispositionRequester" }),
  dispositionApprovalsApproved: many(dispositionApprovals, { relationName: "dispositionApprover" }),
  movements: many(inventoryMovements),
  shipmentsCreated: many(outboundShipments, { relationName: "shipmentCreator" }),
  shipmentsDispatched: many(outboundShipments, { relationName: "shipmentDispatcher" }),
  shipmentsLabeled: many(outboundShipments, { relationName: "shipmentLabelUploader" }),
  shipmentPicks: many(shipmentPicks),
  attachmentsUploaded: many(attachments),
  notifications: many(notifications),
}));

export const userPermissionOverridesRelations = relations(userPermissionOverrides, ({ one }) => ({
  user: one(users, {
    fields: [userPermissionOverrides.userId],
    references: [users.id],
  }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, {
    fields: [accounts.userId],
    references: [users.id],
  }),
}));

export const twoFactorRelations = relations(twoFactorTable, ({ one }) => ({
  user: one(users, {
    fields: [twoFactorTable.userId],
    references: [users.id],
  }),
}));

export const passkeysRelations = relations(passkeys, ({ one }) => ({
  user: one(users, {
    fields: [passkeys.userId],
    references: [users.id],
  }),
}));

export const ebayAccountsRelations = relations(ebayAccounts, ({ many }) => ({
  userAssignments: many(userEbayAccountAssignments),
  rmaRecords: many(rmaRecords),
  outboundShipments: many(outboundShipments),
  relistDispositionItems: many(dispositionItems),
  listings: many(inventoryListings),
}));

export const userEbayAccountAssignmentsRelations = relations(
  userEbayAccountAssignments,
  ({ one }) => ({
    user: one(users, {
      fields: [userEbayAccountAssignments.userId],
      references: [users.id],
    }),
    ebayAccount: one(ebayAccounts, {
      fields: [userEbayAccountAssignments.ebayAccountId],
      references: [ebayAccounts.id],
    }),
  })
);

export const warehouseLocationsRelations = relations(warehouseLocations, ({ many }) => ({
  userAssignments: many(userWarehouseLocationAssignments),
  receivingSessions: many(physicalReceivingSessions),
  balances: many(inventoryBalances),
  serializedUnits: many(serializedUnits),
  sourceMovements: many(inventoryMovements, { relationName: "sourceLocation" }),
  destinationMovements: many(inventoryMovements, { relationName: "destinationLocation" }),
  shipmentPicks: many(shipmentPicks),
  targetDispositionItems: many(dispositionItems),
}));

export const userWarehouseLocationAssignmentsRelations = relations(
  userWarehouseLocationAssignments,
  ({ one }) => ({
    user: one(users, {
      fields: [userWarehouseLocationAssignments.userId],
      references: [users.id],
    }),
    warehouseLocation: one(warehouseLocations, {
      fields: [userWarehouseLocationAssignments.warehouseLocationId],
      references: [warehouseLocations.id],
    }),
  })
);

export const externalVendorsRelations = relations(externalVendors, ({ many }) => ({
  dispositionItems: many(dispositionItems),
  outboundShipments: many(outboundShipments),
  supplierRefunds: many(supplierRefunds),
}));

export const rmaSequencesRelations = relations(rmaSequences, ({ many }) => ({
  rmaRecords: many(rmaRecords),
}));

export const rmaRecordsRelations = relations(rmaRecords, ({ one, many }) => ({
  sequence: one(rmaSequences, {
    fields: [rmaRecords.sequenceYear],
    references: [rmaSequences.year],
  }),
  ebayAccount: one(ebayAccounts, {
    fields: [rmaRecords.ebayAccountId],
    references: [ebayAccounts.id],
  }),
  createdByUser: one(users, {
    fields: [rmaRecords.createdBy],
    references: [users.id],
  }),
  lineItems: many(rmaLineItems),
  statusHistory: many(rmaStatusHistory),
  receivingSessions: many(physicalReceivingSessions),
  dispositionApprovals: many(dispositionApprovals),
  trackingEvents: many(rmaTrackingEvents),
  outboundShipments: many(outboundShipments),
  supplierRefunds: many(supplierRefunds),
}));

export const rmaTrackingEventsRelations = relations(rmaTrackingEvents, ({ one }) => ({
  rmaRecord: one(rmaRecords, {
    fields: [rmaTrackingEvents.rmaId],
    references: [rmaRecords.id],
  }),
}));

export const rmaLineItemsRelations = relations(rmaLineItems, ({ one, many }) => ({
  rmaRecord: one(rmaRecords, {
    fields: [rmaLineItems.rmaId],
    references: [rmaRecords.id],
  }),
  serializedUnits: many(serializedUnits),
  inspectionSessions: many(inspectionSessions),
  dispositionItems: many(dispositionItems),
  physicalReceivingItems: many(physicalReceivingItems),
  inventoryProduct: one(inventoryProducts, {
    fields: [rmaLineItems.inventoryProductId],
    references: [inventoryProducts.id],
  }),
}));

export const rmaStatusHistoryRelations = relations(rmaStatusHistory, ({ one }) => ({
  rmaRecord: one(rmaRecords, {
    fields: [rmaStatusHistory.rmaId],
    references: [rmaRecords.id],
  }),
  actor: one(users, {
    fields: [rmaStatusHistory.actorId],
    references: [users.id],
  }),
}));

export const physicalReceivingSessionsRelations = relations(
  physicalReceivingSessions,
  ({ one, many }) => ({
    rmaRecord: one(rmaRecords, {
      fields: [physicalReceivingSessions.rmaId],
      references: [rmaRecords.id],
    }),
    receivedByUser: one(users, {
      fields: [physicalReceivingSessions.receivedBy],
      references: [users.id],
    }),
    receivingLocation: one(warehouseLocations, {
      fields: [physicalReceivingSessions.receivingLocationId],
      references: [warehouseLocations.id],
    }),
    items: many(physicalReceivingItems),
  })
);

export const physicalReceivingItemsRelations = relations(
  physicalReceivingItems,
  ({ one }) => ({
    receivingSession: one(physicalReceivingSessions, {
      fields: [physicalReceivingItems.receivingSessionId],
      references: [physicalReceivingSessions.id],
    }),
    rmaLineItem: one(rmaLineItems, {
      fields: [physicalReceivingItems.rmaLineItemId],
      references: [rmaLineItems.id],
    }),
  })
);

export const inspectionSessionsRelations = relations(inspectionSessions, ({ one }) => ({
  rmaLineItem: one(rmaLineItems, {
    fields: [inspectionSessions.rmaLineItemId],
    references: [rmaLineItems.id],
  }),
  inspector: one(users, {
    fields: [inspectionSessions.inspectorId],
    references: [users.id],
  }),
}));

export const dispositionApprovalsRelations = relations(
  dispositionApprovals,
  ({ one, many }) => ({
    rmaRecord: one(rmaRecords, {
      fields: [dispositionApprovals.rmaId],
      references: [rmaRecords.id],
    }),
    requestedByUser: one(users, {
      fields: [dispositionApprovals.requestedBy],
      references: [users.id],
      relationName: "dispositionRequester",
    }),
    approvedByUser: one(users, {
      fields: [dispositionApprovals.approvedBy],
      references: [users.id],
      relationName: "dispositionApprover",
    }),
    items: many(dispositionItems),
    outboundShipments: many(outboundShipments),
  })
);

export const dispositionItemsRelations = relations(dispositionItems, ({ one, many }) => ({
  dispositionApproval: one(dispositionApprovals, {
    fields: [dispositionItems.dispositionApprovalId],
    references: [dispositionApprovals.id],
  }),
  rmaLineItem: one(rmaLineItems, {
    fields: [dispositionItems.rmaLineItemId],
    references: [rmaLineItems.id],
  }),
  serializedUnit: one(serializedUnits, {
    fields: [dispositionItems.serializedUnitId],
    references: [serializedUnits.id],
  }),
  targetLocation: one(warehouseLocations, {
    fields: [dispositionItems.targetLocationId],
    references: [warehouseLocations.id],
  }),
  relistEbayAccount: one(ebayAccounts, {
    fields: [dispositionItems.relistEbayAccountId],
    references: [ebayAccounts.id],
  }),
  vendor: one(externalVendors, {
    fields: [dispositionItems.vendorId],
    references: [externalVendors.id],
  }),
  outboundShipmentItems: many(outboundShipmentItems),
  scrapAuthorizer: one(users, {
    fields: [dispositionItems.scrapAuthorizedBy],
    references: [users.id],
  }),
  executor: one(users, {
    fields: [dispositionItems.executedBy],
    references: [users.id],
  }),
}));

export const inventoryBalancesRelations = relations(inventoryBalances, ({ one }) => ({
  location: one(warehouseLocations, {
    fields: [inventoryBalances.locationId],
    references: [warehouseLocations.id],
  }),
}));

export const inventoryProductsRelations = relations(inventoryProducts, ({ many }) => ({
  listings: many(inventoryListings),
  rmaLineItems: many(rmaLineItems),
}));

export const inventoryListingsRelations = relations(inventoryListings, ({ one }) => ({
  inventoryProduct: one(inventoryProducts, {
    fields: [inventoryListings.inventoryProductId],
    references: [inventoryProducts.id],
  }),
  ebayAccount: one(ebayAccounts, {
    fields: [inventoryListings.ebayAccountId],
    references: [ebayAccounts.id],
  }),
}));

export const inventoryMovementsRelations = relations(
  inventoryMovements,
  ({ one, many }) => ({
    sourceLocation: one(warehouseLocations, {
      fields: [inventoryMovements.sourceLocationId],
      references: [warehouseLocations.id],
      relationName: "sourceLocation",
    }),
    destinationLocation: one(warehouseLocations, {
      fields: [inventoryMovements.destinationLocationId],
      references: [warehouseLocations.id],
      relationName: "destinationLocation",
    }),
    actor: one(users, {
      fields: [inventoryMovements.actorId],
      references: [users.id],
    }),
    serializedItems: many(inventoryMovementSerializedItems),
  })
);

export const serializedUnitsRelations = relations(serializedUnits, ({ one, many }) => ({
  rmaLineItem: one(rmaLineItems, {
    fields: [serializedUnits.rmaLineItemId],
    references: [rmaLineItems.id],
  }),
  currentLocation: one(warehouseLocations, {
    fields: [serializedUnits.currentLocationId],
    references: [warehouseLocations.id],
  }),
  movementItems: many(inventoryMovementSerializedItems),
  dispositionItems: many(dispositionItems),
  shipmentPicks: many(shipmentPicks),
}));

export const inventoryMovementSerializedItemsRelations = relations(
  inventoryMovementSerializedItems,
  ({ one }) => ({
    movement: one(inventoryMovements, {
      fields: [inventoryMovementSerializedItems.inventoryMovementId],
      references: [inventoryMovements.id],
    }),
    serializedUnit: one(serializedUnits, {
      fields: [inventoryMovementSerializedItems.serializedUnitId],
      references: [serializedUnits.id],
    }),
  })
);

export const outboundShipmentsRelations = relations(outboundShipments, ({ one, many }) => ({
  ebayAccount: one(ebayAccounts, {
    fields: [outboundShipments.ebayAccountId],
    references: [ebayAccounts.id],
  }),
  createdByUser: one(users, {
    fields: [outboundShipments.createdBy],
    references: [users.id],
    relationName: "shipmentCreator",
  }),
  dispatchedByUser: one(users, {
    fields: [outboundShipments.dispatchedBy],
    references: [users.id],
    relationName: "shipmentDispatcher",
  }),
  labelUploadedByUser: one(users, {
    fields: [outboundShipments.labelUploadedBy],
    references: [users.id],
    relationName: "shipmentLabelUploader",
  }),
  vendor: one(externalVendors, {
    fields: [outboundShipments.vendorId],
    references: [externalVendors.id],
  }),
  rmaRecord: one(rmaRecords, {
    fields: [outboundShipments.rmaId],
    references: [rmaRecords.id],
  }),
  dispositionApproval: one(dispositionApprovals, {
    fields: [outboundShipments.dispositionApprovalId],
    references: [dispositionApprovals.id],
  }),
  items: many(outboundShipmentItems),
  trackingEvents: many(shipmentTrackingEvents),
}));

export const shipmentTrackingEventsRelations = relations(shipmentTrackingEvents, ({ one }) => ({
  shipment: one(outboundShipments, {
    fields: [shipmentTrackingEvents.shipmentId],
    references: [outboundShipments.id],
  }),
}));

export const outboundShipmentItemsRelations = relations(
  outboundShipmentItems,
  ({ one, many }) => ({
    shipment: one(outboundShipments, {
      fields: [outboundShipmentItems.shipmentId],
      references: [outboundShipments.id],
    }),
    sourceDispositionItem: one(dispositionItems, {
      fields: [outboundShipmentItems.sourceDispositionItemId],
      references: [dispositionItems.id],
    }),
    picks: many(shipmentPicks),
  })
);

export const shipmentPicksRelations = relations(shipmentPicks, ({ one }) => ({
  shipmentItem: one(outboundShipmentItems, {
    fields: [shipmentPicks.shipmentItemId],
    references: [outboundShipmentItems.id],
  }),
  serializedUnit: one(serializedUnits, {
    fields: [shipmentPicks.serializedUnitId],
    references: [serializedUnits.id],
  }),
  location: one(warehouseLocations, {
    fields: [shipmentPicks.locationId],
    references: [warehouseLocations.id],
  }),
  pickedByUser: one(users, {
    fields: [shipmentPicks.pickedBy],
    references: [users.id],
  }),
}));

export const attachmentsRelations = relations(attachments, ({ one }) => ({
  uploader: one(users, {
    fields: [attachments.uploadedBy],
    references: [users.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
}));

export const supplierRefundsRelations = relations(supplierRefunds, ({ one }) => ({
  rma: one(rmaRecords, {
    fields: [supplierRefunds.rmaId],
    references: [rmaRecords.id],
  }),
  ebayAccount: one(ebayAccounts, {
    fields: [supplierRefunds.ebayAccountId],
    references: [ebayAccounts.id],
  }),
  vendor: one(externalVendors, {
    fields: [supplierRefunds.vendorId],
    references: [externalVendors.id],
  }),
  createdByUser: one(users, {
    fields: [supplierRefunds.createdBy],
    references: [users.id],
  }),
  updatedByUser: one(users, {
    fields: [supplierRefunds.updatedBy],
    references: [users.id],
  }),
}));

export const inboundStockShipmentsRelations = relations(inboundStockShipments, ({ one, many }) => ({
  createdByUser: one(users, {
    fields: [inboundStockShipments.createdBy],
    references: [users.id],
    relationName: "inboundStockCreator",
  }),
  receivedByUser: one(users, {
    fields: [inboundStockShipments.receivedBy],
    references: [users.id],
    relationName: "inboundStockReceiver",
  }),
  items: many(inboundStockShipmentItems),
}));

export const inboundStockShipmentItemsRelations = relations(inboundStockShipmentItems, ({ one }) => ({
  shipment: one(inboundStockShipments, {
    fields: [inboundStockShipmentItems.shipmentId],
    references: [inboundStockShipments.id],
  }),
  product: one(inventoryProducts, {
    fields: [inboundStockShipmentItems.productId],
    references: [inventoryProducts.id],
  }),
}));
