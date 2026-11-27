import { describe, expect, it } from "vitest";
import { getShippingPendingAction } from "@/lib/workflow/actions";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import type { Role } from "@/lib/rbac/roles";
const shipment=(status:string,picked=0)=>({status,purpose:"ORDER",items:[{requestedQuantity:2,pickedQuantity:picked},{requestedQuantity:2,pickedQuantity:picked}]});
describe("role-specific shipment action markers",()=>{
  it.each([
    ["WAREHOUSE_STAFF","PENDING",0,"pick"], ["WAREHOUSE_STAFF","PICKING",1,"pick"],
    ["WAREHOUSE_STAFF","PICKING",2,"pack"], ["WAREHOUSE_STAFF","AWAITING_LABEL",2,null],
    ["LABEL_CREATOR","AWAITING_LABEL",2,"label"], ["LABEL_CREATOR","PACKED",2,null],
    ["WAREHOUSE_STAFF","PACKED",2,"dispatch"], ["VIEW_ONLY","PENDING",0,null],
    ["ADMIN","CANCELLED",2,null], ["ADMIN","DISPATCHED",2,null],
  ] as const)("%s sees the correct %s action",(role,status,picked,action)=>expect(getShippingPendingAction(shipment(status,picked),{role})).toBe(action));
  it("marks supplier draft labels only for users who can submit them",()=>{
    const draft={...shipment("DRAFT"),purpose:"SUPPLIER_RETURN"};
    expect(getShippingPendingAction(draft,{role:"EBAY_STAFF"})).toBe("supplierLabel");
    expect(getShippingPendingAction(draft,{role:"LABEL_CREATOR"})).toBeNull();
  });
  it("honors combined roles and explicit revoked permissions",()=>{
    expect(getShippingPendingAction(shipment("AWAITING_LABEL",2),{role:"EBAY_STAFF",roles:["EBAY_STAFF","LABEL_CREATOR"]})).toBe("label");
    const permissions=[...ROLE_PERMISSIONS["LABEL_CREATOR" as Role]].filter(p=>p!=="SHIPPING_CREATE_LABEL");
    expect(getShippingPendingAction(shipment("AWAITING_LABEL",2),{role:"LABEL_CREATOR",permissions})).toBeNull();
  });
});
