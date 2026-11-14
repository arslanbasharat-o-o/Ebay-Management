export interface SeedEbayAccount {
  id: string;
  accountName: string;
  accountCode: string;
  sellerUsername: string;
  isActive: boolean;
  notes: string;
}

export const SEED_EBAY_ACCOUNTS: SeedEbayAccount[] = [
  {
    id: "e0000001-0000-0000-0000-000000000001",
    accountName: "TXParts-Direct",
    accountCode: "EBAY-DIR",
    sellerUsername: "txparts_direct",
    isActive: true,
    notes: "Primary consumer electronics and parts sales channel. High volume returns.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000002",
    accountName: "TXParts-Refurb-Shop",
    accountCode: "EBAY-REF",
    sellerUsername: "txparts_refurb",
    isActive: true,
    notes: "Certified refurbished iPhone and Galaxy devices. Grade A and Grade B units.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000003",
    accountName: "TXParts-Wholesale-Supply",
    accountCode: "EBAY-WHO",
    sellerUsername: "txparts_wholesale",
    isActive: true,
    notes: "B2B bulk supply for commercial repair shops. Multi-line return orders.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000004",
    accountName: "TXParts-OLED-Depot",
    accountCode: "EBAY-OLED",
    sellerUsername: "txparts_oled_depot",
    isActive: true,
    notes: "Specialized OEM and aftermarket OLED/LCD screen replacements.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000005",
    accountName: "TXParts-Batteries-Plus",
    accountCode: "EBAY-BAT",
    sellerUsername: "txparts_batteries",
    isActive: true,
    notes: "High capacity replacement batteries with cycle test tracking.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000006",
    accountName: "TXParts-Mobile-Outlet",
    accountCode: "EBAY-MOB",
    sellerUsername: "txparts_mobile_outlet",
    isActive: true,
    notes: "Mobile phone parts, housings, chassis, and glass panels.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000007",
    accountName: "TXParts-Accessories",
    accountCode: "EBAY-ACC",
    sellerUsername: "txparts_accessories",
    isActive: true,
    notes: "Fast chargers, cables, audio adapters, and wireless charging pads.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000008",
    accountName: "TXParts-PartsHub",
    accountCode: "EBAY-HUB",
    sellerUsername: "txparts_hub",
    isActive: true,
    notes: "Small parts, flex cables, microphone assemblies, and logic board chips.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000009",
    accountName: "TXParts-Liquidators",
    accountCode: "EBAY-LIQ",
    sellerUsername: "txparts_liquidation",
    isActive: true,
    notes: "Overstock clearance and as-is liquidation lots.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000010",
    accountName: "TXParts-Texas-Distribution",
    accountCode: "EBAY-TXD",
    sellerUsername: "txparts_texas_dist",
    isActive: true,
    notes: "Regional fulfillment for Southwestern repair technicians.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000011",
    accountName: "TXParts-ProRepair",
    accountCode: "EBAY-PRO",
    sellerUsername: "txparts_pro_repair",
    isActive: true,
    notes: "Precision tools, rework stations, thermal pads, and adhesives.",
  },
  {
    id: "e0000001-0000-0000-0000-000000000012",
    accountName: "TXParts-Clearance",
    accountCode: "EBAY-CLR",
    sellerUsername: "txparts_clearance",
    isActive: true,
    notes: "Scratch-and-dent discounts and end-of-life component clearance.",
  },
];
