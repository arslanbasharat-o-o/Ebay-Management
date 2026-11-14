import type { Role } from "@/lib/rbac/roles";

export interface SeedUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: "ACTIVE" | "INACTIVE";
  totpSecret: string;
  backupCodes: string[];
  assignedAccountIds: string[];
  assignedLocationCodes: string[];
}

export const DEMO_PASSWORD_PLAIN = "EnterpriseDemo2026!";
export const DEMO_TOTP_SECRET = "JBSWY3DPEHPK3PXP";

export const SEED_USERS: SeedUser[] = [
  {
    id: "u0000001-0000-0000-0000-000000000001",
    email: "admin@txparts.internal",
    name: "Sarah Jenkins (Super Admin)",
    role: "SUPER_ADMIN",
    status: "ACTIVE",
    totpSecret: DEMO_TOTP_SECRET,
    backupCodes: ["11112222", "33334444", "55556666", "77778888"],
    assignedAccountIds: [], // All accounts
    assignedLocationCodes: [], // All locations
  },
  {
    id: "u0000001-0000-0000-0000-000000000002",
    email: "ops.manager@txparts.internal",
    name: "Marcus Vance (Operations Manager)",
    role: "OPERATIONS_MANAGER",
    status: "ACTIVE",
    totpSecret: DEMO_TOTP_SECRET,
    backupCodes: ["22223333", "44445555", "66667777", "88889999"],
    assignedAccountIds: [], // All accounts
    assignedLocationCodes: [], // All locations
  },
  {
    id: "u0000001-0000-0000-0000-000000000003",
    email: "ebay.operator1@txparts.internal",
    name: "Elena Rodriguez (eBay Operator)",
    role: "EBAY_ACCOUNT_OPERATOR",
    status: "ACTIVE",
    totpSecret: DEMO_TOTP_SECRET,
    backupCodes: ["33334444", "55556666", "77778888", "99990000"],
    // Scoped strictly to TXParts-Direct (01) and TXParts-OLED-Depot (04)
    assignedAccountIds: [
      "e0000001-0000-0000-0000-000000000001",
      "e0000001-0000-0000-0000-000000000004",
    ],
    assignedLocationCodes: [],
  },
  {
    id: "u0000001-0000-0000-0000-000000000004",
    email: "receiving.dock@txparts.internal",
    name: "David Kim (Receiving Lead)",
    role: "RECEIVING_OPERATOR",
    status: "ACTIVE",
    totpSecret: DEMO_TOTP_SECRET,
    backupCodes: ["44445555", "66667777", "88889999", "00001111"],
    assignedAccountIds: [],
    assignedLocationCodes: ["RCV-DOCK-1", "RCV-DOCK-2"],
  },
  {
    id: "u0000001-0000-0000-0000-000000000005",
    email: "inspector.tech@txparts.internal",
    name: "Aisha Patel (Senior Inspector)",
    role: "INSPECTOR",
    status: "ACTIVE",
    totpSecret: DEMO_TOTP_SECRET,
    backupCodes: ["55556666", "77778888", "99990000", "11112222"],
    assignedAccountIds: [],
    assignedLocationCodes: ["INSP-BAY-A", "INSP-BAY-B"],
  },
  {
    id: "u0000001-0000-0000-0000-000000000006",
    email: "inventory.controller@txparts.internal",
    name: "Carlos Mendez (Inventory Controller)",
    role: "INVENTORY_CONTROLLER",
    status: "ACTIVE",
    totpSecret: DEMO_TOTP_SECRET,
    backupCodes: ["66667777", "88889999", "00001111", "22223333"],
    assignedAccountIds: [],
    assignedLocationCodes: [], // Full warehouse stock locations
  },
  {
    id: "u0000001-0000-0000-0000-000000000007",
    email: "shipping.lead@txparts.internal",
    name: "James O'Connor (Shipping Lead)",
    role: "SHIPPING_OPERATOR",
    status: "ACTIVE",
    totpSecret: DEMO_TOTP_SECRET,
    backupCodes: ["77778888", "99990000", "11112222", "33334444"],
    assignedAccountIds: [],
    assignedLocationCodes: ["SHIP-STAGE-01", "SHIP-STAGE-02"],
  },
  {
    id: "u0000001-0000-0000-0000-000000000008",
    email: "auditor@txparts.internal",
    name: "Rachel Chen (Compliance Auditor)",
    role: "VIEWER_AUDITOR",
    status: "ACTIVE",
    totpSecret: DEMO_TOTP_SECRET,
    backupCodes: ["88889999", "00001111", "22223333", "44445555"],
    assignedAccountIds: [], // Read-only all accounts
    assignedLocationCodes: [],
  },
];
