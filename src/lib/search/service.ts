import { db } from "@/lib/db";
import {
  rmaRecords,
  rmaLineItems,
  outboundShipments,
  outboundShipmentItems,
  shipmentPicks,
  inventoryMovements,
  physicalReceivingSessions,
  serializedUnits,
  dispositionItems,
  dispositionApprovals,
  externalVendors,
  ebayAccounts,
} from "@/lib/db/schema";
import { eq, and, or, ilike, inArray, notInArray, ne, isNull, sql, exists, notExists, type SQL } from "drizzle-orm";
import { assertPermission, hasPermission, type UserSessionContext } from "@/lib/rbac/permissions";
import { PERMISSIONS } from "@/lib/rbac/roles";
import { isLocationScopedOperationalUser } from "@/lib/rbac/scoping";
import { formatDisplayValue } from "@/lib/ui/display-labels";

export type SearchEntityType = "RMA" | "SHIPMENT" | "INVENTORY_UNIT" | "VENDOR" | "DISPOSITION";

export type SearchIdentifierType =
  | "RMA_NUMBER"
  | "RETURN_ID"
  | "ORDER_ID"
  | "ITEM_ID"
  | "SKU"
  | "INBOUND_TRACKING"
  | "OUTBOUND_TRACKING"
  | "SERIAL"
  | "SHIPMENT_NUMBER"
  | "VENDOR_RMA"
  | "VENDOR_NAME";

export interface SearchHit {
  id: string;
  entityType: SearchEntityType;
  identifierType: SearchIdentifierType;
  matchedValue: string;
  title: string;
  subtitle: string;
  status: string;
  accountId?: string | null;
  accountName?: string | null;
  url: string;
  createdAt?: Date | string | null;
  metadata?: Record<string, unknown>;
}

export interface SearchOptions {
  query: string;
  user: UserSessionContext;
  entityType?: "ALL" | "RMA" | "SHIPMENT" | "INVENTORY" | "VENDOR";
  page?: number;
  limit?: number;
}

export interface SearchResult {
  hits: SearchHit[];
  totalHits: number;
  page: number;
  limit: number;
  totalPages: number;
  query: string;
}

/**
 * Global Search Service Across All 9 Identifiers:
 * (1) RMA number
 * (2) eBay Return Request ID
 * (3) eBay Order ID
 * (4) eBay Item ID
 * (5) SKU
 * (6) Inbound & Outbound Tracking numbers
 * (7) Serial number
 * (8) Shipment number
 * (9) Vendor RMA / Vendor Name
 *
 * Enforces RBAC account-level scopes (EBAY_STAFF only sees records for assigned eBay accounts).
 */
export async function executeGlobalSearch(options: SearchOptions): Promise<SearchResult> {
  const { query, user, entityType = "ALL", page = 1, limit = 20 } = options;
  const cleanQuery = (query || "").trim();

  const requestedPermission = {
    RMA: PERMISSIONS.RMA_VIEW,
    SHIPMENT: PERMISSIONS.SHIPPING_VIEW,
    INVENTORY: PERMISSIONS.INVENTORY_VIEW,
    VENDOR: PERMISSIONS.VENDOR_VIEW,
  } as const;
  if (entityType !== "ALL") {
    assertPermission(user, requestedPermission[entityType]);
  }

  const canSearchRma = hasPermission(user, PERMISSIONS.RMA_VIEW);
  const canSearchShipping = hasPermission(user, PERMISSIONS.SHIPPING_VIEW);
  const canSearchInventory = hasPermission(user, PERMISSIONS.INVENTORY_VIEW);
  const canSearchDisposition = hasPermission(user, PERMISSIONS.DISPOSITION_VIEW);
  const canSearchVendors = hasPermission(user, PERMISSIONS.VENDOR_VIEW);

  if (!cleanQuery) {
    return {
      hits: [],
      totalHits: 0,
      page,
      limit,
      totalPages: 0,
      query: "",
    };
  }

  const isOperator = hasPermission(user, PERMISSIONS.EBAY_ACCOUNT_VIEW) && !hasPermission(user, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
  const assignedAccounts = user.assignedAccountIds || [];
  const locationScopedRole = isLocationScopedOperationalUser(user);
  const assignedLocations = user.assignedLocationIds || [];

  // Inspection sessions have no warehouse-bay assignment in the current
  // schema. Do not expose a broad search result set to an unassigned inspector.
  if (locationScopedRole && assignedLocations.length === 0) {
    return { hits: [], totalHits: 0, page, limit, totalPages: 0, query: cleanQuery };
  }

  // If operator has 0 assigned accounts, they cannot access any account-scoped RMA or shipment data
  if (isOperator && assignedAccounts.length === 0 && (entityType === "RMA" || entityType === "SHIPMENT")) {
    return {
      hits: [],
      totalHits: 0,
      page,
      limit,
      totalPages: 0,
      query: cleanQuery,
    };
  }

  const term = `%${cleanQuery}%`;
  const hits: SearchHit[] = [];

  // --------------------------------------------------------------------------
  // 1, 2, 3, 6(Inbound): RMA Records Search (RMA #, Return ID, Order ID, Inbound Tracking)
  // --------------------------------------------------------------------------
  if (canSearchRma && (entityType === "ALL" || entityType === "RMA")) {
    const rmaConditions = [
      ilike(rmaRecords.rmaNumber, term),
      ilike(rmaRecords.returnRequestId, term),
      ilike(rmaRecords.orderId, term),
      ilike(rmaRecords.trackingNumber, term),
      ilike(rmaRecords.buyerUsername, term),
    ];

    let whereClause = and(eq(rmaRecords.isArchived, false), or(...rmaConditions));
    if (locationScopedRole) {
      whereClause = assignedLocations.length > 0
        ? and(whereClause, exists(db
            .select({ id: physicalReceivingSessions.id })
            .from(physicalReceivingSessions)
            .where(and(
              eq(physicalReceivingSessions.rmaId, rmaRecords.id),
              inArray(physicalReceivingSessions.receivingLocationId, assignedLocations)
            ))))
        : sql`1 = 0`;
    }
    if (isOperator) {
      if (assignedAccounts.length > 0) {
        whereClause = and(whereClause, inArray(rmaRecords.ebayAccountId, assignedAccounts));
      } else {
        whereClause = sql`1 = 0`;
      }
    }

    const rmaMatches = await db
      .select({
        id: rmaRecords.id,
        rmaNumber: rmaRecords.rmaNumber,
        returnRequestId: rmaRecords.returnRequestId,
        orderId: rmaRecords.orderId,
        trackingNumber: rmaRecords.trackingNumber,
        status: rmaRecords.status,
        buyerUsername: rmaRecords.buyerUsername,
        accountId: rmaRecords.ebayAccountId,
        accountName: ebayAccounts.accountName,
        createdAt: rmaRecords.createdAt,
      })
      .from(rmaRecords)
      .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(whereClause)
      .limit(50);

    for (const r of rmaMatches) {
      let identifierType: SearchIdentifierType = "RMA_NUMBER";
      let matchedVal = r.rmaNumber;

      const qLower = cleanQuery.toLowerCase();
      if (r.returnRequestId && r.returnRequestId.toLowerCase().includes(qLower)) {
        identifierType = "RETURN_ID";
        matchedVal = r.returnRequestId;
      } else if (r.orderId && r.orderId.toLowerCase().includes(qLower)) {
        identifierType = "ORDER_ID";
        matchedVal = r.orderId;
      } else if (r.trackingNumber && r.trackingNumber.toLowerCase().includes(qLower)) {
        identifierType = "INBOUND_TRACKING";
        matchedVal = r.trackingNumber;
      }

      hits.push({
        id: r.id,
        entityType: "RMA",
        identifierType,
        matchedValue: matchedVal,
        title: `${r.rmaNumber} - ${r.buyerUsername}`,
        subtitle: `eBay account: ${r.accountName || "Unknown"} · Order: ${r.orderId || "Not provided"} · Return request: ${r.returnRequestId || "Not provided"}`,
        status: r.status,
        accountId: r.accountId,
        accountName: r.accountName,
        url: `/rma/${r.id}`,
        createdAt: r.createdAt,
      });
    }
  }

  // --------------------------------------------------------------------------
  // 4, 5: RMA Line Items (Item ID, SKU)
  // --------------------------------------------------------------------------
  const canSearchRmaLines =
    canSearchRma && (entityType === "ALL" || entityType === "RMA" || entityType === "INVENTORY");
  if (canSearchRmaLines) {
    const lineConditions = [
      ilike(rmaLineItems.itemId, term),
      ilike(rmaLineItems.sku, term),
      ilike(rmaLineItems.title, term),
    ];

    let lineWhere = and(eq(rmaRecords.isArchived, false), or(...lineConditions));
    if (locationScopedRole) {
      lineWhere = assignedLocations.length > 0
        ? and(lineWhere, exists(db
            .select({ id: physicalReceivingSessions.id })
            .from(physicalReceivingSessions)
            .where(and(
              eq(physicalReceivingSessions.rmaId, rmaRecords.id),
              inArray(physicalReceivingSessions.receivingLocationId, assignedLocations)
            ))))
        : sql`1 = 0`;
    }
    if (isOperator) {
      if (assignedAccounts.length > 0) {
        lineWhere = and(lineWhere, inArray(rmaRecords.ebayAccountId, assignedAccounts));
      } else {
        lineWhere = sql`1 = 0`;
      }
    }

    const lineMatches = await db
      .select({
        lineId: rmaLineItems.id,
        rmaId: rmaLineItems.rmaId,
        sku: rmaLineItems.sku,
        itemId: rmaLineItems.itemId,
        title: rmaLineItems.title,
        rmaNumber: rmaRecords.rmaNumber,
        rmaStatus: rmaRecords.status,
        accountId: rmaRecords.ebayAccountId,
        accountName: ebayAccounts.accountName,
        createdAt: rmaLineItems.createdAt,
      })
      .from(rmaLineItems)
      .innerJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
      .leftJoin(ebayAccounts, eq(rmaRecords.ebayAccountId, ebayAccounts.id))
      .where(lineWhere)
      .limit(50);

    for (const l of lineMatches) {
      const qLower = cleanQuery.toLowerCase();
      let idType: SearchIdentifierType = "SKU";
      let matchedVal = l.sku;

      if (l.itemId && l.itemId.toLowerCase().includes(qLower)) {
        idType = "ITEM_ID";
        matchedVal = l.itemId;
      }

      hits.push({
        id: l.rmaId,
        entityType: "RMA",
        identifierType: idType,
        matchedValue: matchedVal,
        title: `${l.sku} - ${l.title}`,
        subtitle: `Return number: ${l.rmaNumber} · eBay item number: ${l.itemId || "Not provided"}`,
        status: l.rmaStatus,
        accountId: l.accountId,
        accountName: l.accountName,
        url: `/rma/${l.rmaId}`,
        createdAt: l.createdAt,
        metadata: {
          sku: l.sku,
          itemId: l.itemId,
        },
      });
    }
  }

  // --------------------------------------------------------------------------
  // 6(Outbound), 8: Outbound Shipments (Shipment #, Outbound Tracking)
  // --------------------------------------------------------------------------
  if (canSearchShipping && (entityType === "ALL" || entityType === "SHIPMENT")) {
    const shpConditions = [
      ilike(outboundShipments.shipmentNumber, term),
      ilike(outboundShipments.trackingNumber, term),
      ilike(outboundShipments.customerName, term),
      ilike(outboundShipments.externalOrderId, term),
    ];

    let shpWhere = or(...shpConditions);
    if (locationScopedRole) {
      if (assignedLocations.length === 0) {
        shpWhere = sql`1 = 0`;
      } else {
        const reservations = db
          .select({ id: inventoryMovements.id })
          .from(inventoryMovements)
          .where(and(
            eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
            eq(inventoryMovements.sourceReferenceId, outboundShipments.id),
            eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION")
          ));
        const outOfScopeReservations = db
          .select({ id: inventoryMovements.id })
          .from(inventoryMovements)
          .where(and(
            eq(inventoryMovements.sourceReferenceType, "SHIPMENT"),
            eq(inventoryMovements.sourceReferenceId, outboundShipments.id),
            eq(inventoryMovements.movementType, "SHIPMENT_RESERVATION"),
            notInArray(inventoryMovements.sourceLocationId, assignedLocations)
          ));
        const outOfScopePicks = db
          .select({ id: shipmentPicks.id })
          .from(shipmentPicks)
          .innerJoin(outboundShipmentItems, eq(shipmentPicks.shipmentItemId, outboundShipmentItems.id))
          .where(and(
            eq(outboundShipmentItems.shipmentId, outboundShipments.id),
            notInArray(shipmentPicks.locationId, assignedLocations)
          ));
        shpWhere = and(shpWhere, exists(reservations), notExists(outOfScopeReservations), notExists(outOfScopePicks));
      }
    }
    if (isOperator) {
      if (assignedAccounts.length > 0) {
        shpWhere = and(
          shpWhere,
          inArray(outboundShipments.ebayAccountId, assignedAccounts)
        );
      } else {
        shpWhere = sql`1 = 0`;
      }
    }

    const shpMatches = await db
      .select({
        id: outboundShipments.id,
        shipmentNumber: outboundShipments.shipmentNumber,
        trackingNumber: outboundShipments.trackingNumber,
        carrier: outboundShipments.carrier,
        status: outboundShipments.status,
        customerName: outboundShipments.customerName,
        externalOrderId: outboundShipments.externalOrderId,
        accountId: outboundShipments.ebayAccountId,
        accountName: ebayAccounts.accountName,
        createdAt: outboundShipments.createdAt,
      })
      .from(outboundShipments)
      .leftJoin(ebayAccounts, eq(outboundShipments.ebayAccountId, ebayAccounts.id))
      .where(shpWhere)
      .limit(50);

    for (const s of shpMatches) {
      const qLower = cleanQuery.toLowerCase();
      let idType: SearchIdentifierType = "SHIPMENT_NUMBER";
      let matchedVal = s.shipmentNumber;

      if (s.trackingNumber && s.trackingNumber.toLowerCase().includes(qLower)) {
        idType = "OUTBOUND_TRACKING";
        matchedVal = s.trackingNumber;
      } else if (s.externalOrderId && s.externalOrderId.toLowerCase().includes(qLower)) {
        idType = "ORDER_ID";
        matchedVal = s.externalOrderId;
      }

      hits.push({
        id: s.id,
        entityType: "SHIPMENT",
        identifierType: idType,
        matchedValue: matchedVal,
        title: `${s.shipmentNumber} - ${s.customerName}`,
        subtitle: `Delivery company: ${s.carrier || "Not provided"} · Tracking: ${s.trackingNumber || "Not provided"} · Order: ${s.externalOrderId || "Not provided"}`,
        status: s.status,
        accountId: s.accountId,
        accountName: s.accountName,
        url: `/shipping/${s.id}`,
        createdAt: s.createdAt,
      });
    }
  }

  // --------------------------------------------------------------------------
  // 7: Serialized Units (Serial Number in Inventory Units)
  // --------------------------------------------------------------------------
  if (canSearchInventory && (entityType === "ALL" || entityType === "INVENTORY")) {
    const serConditions = [
      ilike(serializedUnits.serialNumber, term),
      ilike(serializedUnits.sku, term),
    ];

    let serWhere = and(ne(serializedUnits.currentState, "REMOVED"), or(isNull(rmaRecords.id), eq(rmaRecords.isArchived, false)), or(...serConditions));
    if (isOperator) {
      serWhere = assignedAccounts.length > 0
        ? and(serWhere, inArray(rmaRecords.ebayAccountId, assignedAccounts))
        : sql`1 = 0`;
    }
    if (assignedLocations.length > 0) {
      serWhere = and(serWhere, inArray(serializedUnits.currentLocationId, assignedLocations));
    } else if (locationScopedRole) {
      serWhere = sql`1 = 0`;
    }

    const serMatches = await db
      .select({
        id: serializedUnits.id,
        rmaId: rmaRecords.id,
        sku: serializedUnits.sku,
        serialNumber: serializedUnits.serialNumber,
        currentState: serializedUnits.currentState,
        conditionGrade: serializedUnits.conditionGrade,
        functionalStatus: serializedUnits.functionalStatus,
        createdAt: serializedUnits.createdAt,
      })
      .from(serializedUnits)
      .leftJoin(rmaLineItems, eq(serializedUnits.rmaLineItemId, rmaLineItems.id))
      .leftJoin(rmaRecords, eq(rmaLineItems.rmaId, rmaRecords.id))
      .where(serWhere)
      .limit(30);

    for (const su of serMatches) {
      const qLower = cleanQuery.toLowerCase();
      let idType: SearchIdentifierType = "SERIAL";
      let matchedVal = su.serialNumber || su.sku;

      if (su.sku && su.sku.toLowerCase().includes(qLower)) {
        idType = "SKU";
        matchedVal = su.sku;
      }

      hits.push({
        id: su.id,
        entityType: "INVENTORY_UNIT",
        identifierType: idType,
        matchedValue: matchedVal,
        title: `${su.sku} (item)`,
        subtitle: `Serial number: ${su.serialNumber || "Not provided"} · Status: ${su.currentState}`,
        status: su.currentState,
        url: su.rmaId
          ? `/rma/${su.rmaId}`
          : `/search?q=${encodeURIComponent(matchedVal)}`,
        createdAt: su.createdAt,
        metadata: {
          sku: su.sku,
          serial: su.serialNumber,
        },
      });
    }
  }

  // --------------------------------------------------------------------------
  // 9: Vendor RMA & External Vendors (Vendor RMA #, Vendor Name, Vendor Code)
  // --------------------------------------------------------------------------
  if (
    (entityType === "ALL" || entityType === "VENDOR") &&
    (canSearchDisposition || canSearchVendors)
  ) {
    // 9a. Disposition items with Vendor RMA number
    if (canSearchDisposition) {
      let dispositionWhere: SQL<unknown> | undefined = and(
        eq(rmaRecords.isArchived, false),
        ilike(dispositionItems.vendorRmaNumber, term),
      );
      if (isOperator) {
        dispositionWhere = assignedAccounts.length > 0
          ? and(dispositionWhere, inArray(rmaRecords.ebayAccountId, assignedAccounts))
          : sql`1 = 0`;
      }

      const dispVendorMatches = await db
        .select({
          id: dispositionItems.id,
          vendorRmaNumber: dispositionItems.vendorRmaNumber,
          dispositionApprovalId: dispositionItems.dispositionApprovalId,
          dispositionChannel: dispositionItems.dispositionChannel,
          quantity: dispositionItems.quantity,
          vendorId: dispositionItems.vendorId,
          vendorName: externalVendors.vendorName,
          createdAt: dispositionItems.createdAt,
        })
        .from(dispositionItems)
        .innerJoin(
          dispositionApprovals,
          eq(dispositionItems.dispositionApprovalId, dispositionApprovals.id)
        )
        .innerJoin(rmaRecords, eq(dispositionApprovals.rmaId, rmaRecords.id))
        .leftJoin(externalVendors, eq(dispositionItems.vendorId, externalVendors.id))
        .where(dispositionWhere)
        .limit(30);

      for (const d of dispVendorMatches) {
        if (d.vendorRmaNumber) {
          hits.push({
            id: d.id,
            entityType: "DISPOSITION",
            identifierType: "VENDOR_RMA",
            matchedValue: d.vendorRmaNumber,
            title: `Supplier return: ${d.vendorRmaNumber}`,
            subtitle: `Supplier: ${d.vendorName || "Unknown"} · Items: ${d.quantity} · Next step: ${formatDisplayValue(d.dispositionChannel)}`,
            status: "VENDOR_RETURN",
            url: `/disposition/${d.dispositionApprovalId}`,
            createdAt: d.createdAt,
          });
        }
      }
    }

    // 9b. External Vendors by Name or Code
    if (canSearchVendors) {
      const vendorMatches = await db
        .select({
          id: externalVendors.id,
          vendorName: externalVendors.vendorName,
          vendorCode: externalVendors.vendorCode,
          contactPerson: externalVendors.contactPerson,
          contactEmail: externalVendors.contactEmail,
          createdAt: externalVendors.createdAt,
        })
        .from(externalVendors)
        .where(or(ilike(externalVendors.vendorName, term), ilike(externalVendors.vendorCode, term)))
        .limit(20);

      for (const v of vendorMatches) {
        hits.push({
          id: v.id,
          entityType: "VENDOR",
          identifierType: "VENDOR_NAME",
          matchedValue: v.vendorName,
          title: `${v.vendorName} (${v.vendorCode})`,
          subtitle: `Contact: ${v.contactPerson || "Not provided"} · Email: ${v.contactEmail || "Not provided"}`,
          status: "ACTIVE",
          url: `/vendors`,
          createdAt: v.createdAt,
        });
      }
    }
  }

  // Deduplicate hits by (entityType + id + identifierType)
  const seen = new Set<string>();
  const uniqueHits: SearchHit[] = [];
  for (const h of hits) {
    const key = `${h.entityType}:${h.id}:${h.identifierType}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueHits.push(h);
    }
  }

  // Exact matches first, then partial
  const qClean = cleanQuery.toLowerCase();
  uniqueHits.sort((a, b) => {
    const aExact = a.matchedValue.toLowerCase() === qClean ? 1 : 0;
    const bExact = b.matchedValue.toLowerCase() === qClean ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    const aStartsWith = a.matchedValue.toLowerCase().startsWith(qClean) ? 1 : 0;
    const bStartsWith = b.matchedValue.toLowerCase().startsWith(qClean) ? 1 : 0;
    return bStartsWith - aStartsWith;
  });

  const totalHits = uniqueHits.length;
  const totalPages = Math.ceil(totalHits / limit) || 1;
  const startIndex = (page - 1) * limit;
  const paginatedHits = uniqueHits.slice(startIndex, startIndex + limit);

  return {
    hits: paginatedHits,
    totalHits,
    page,
    limit,
    totalPages,
    query: cleanQuery,
  };
}
