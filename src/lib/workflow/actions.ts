import { hasAnyPermission, hasPermission, type PermissionSubject } from "@/lib/rbac/permissions";
import { PERMISSIONS as P } from "@/lib/rbac/roles";

export type ShippingPendingAction = "supplierLabel" | "pick" | "pack" | "label" | "dispatch";
export interface ActionableShipment {
  status: string;
  purpose?: string;
  shippingLabelAttachmentId?: string | null;
  items: Array<{ requestedQuantity: number; pickedQuantity: number }>;
}

export function getShippingPendingAction(shipment: ActionableShipment, user: PermissionSubject): ShippingPendingAction | null {
  if (!hasPermission(user, P.SHIPPING_VIEW)) return null;
  if (shipment.status === "DRAFT") {
    return shipment.purpose === "SUPPLIER_RETURN" && !shipment.shippingLabelAttachmentId &&
      hasAnyPermission(user, [P.DISPOSITION_PROPOSE]) ? "supplierLabel" : null;
  }
  if (["PENDING", "PARTIALLY_PICKED", "PICKING"].includes(shipment.status)) {
    const needsPicking = shipment.items.some(item => item.pickedQuantity < item.requestedQuantity);
    return needsPicking ? hasPermission(user, P.SHIPPING_PICK) ? "pick" : null
      : shipment.items.length > 0 && hasPermission(user, P.SHIPPING_PACK) ? "pack" : null;
  }
  if (shipment.status === "AWAITING_LABEL") return hasPermission(user, P.SHIPPING_CREATE_LABEL) ? "label" : null;
  if (shipment.status === "PACKED") return hasPermission(user, P.SHIPPING_DISPATCH) ? "dispatch" : null;
  return null;
}

export const SHIPPING_ACTION_LABELS: Record<ShippingPendingAction, string> = {
  supplierLabel: "Add supplier label", pick: "Pick items", pack: "Pack items", label: "Add shipping label", dispatch: "Ship order",
};
