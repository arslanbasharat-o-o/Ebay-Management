export interface SeedLocation {
  id: string;
  code: string;
  name: string;
  zone: string;
  locationType:
    | "RECEIVING"
    | "INSPECTION"
    | "AVAILABLE_STOCK"
    | "REPAIR"
    | "VENDOR_RETURNS"
    | "SCRAP"
    | "HOLD"
    | "SHIPPING_DISPATCH";
  barcode: string;
}

export const SEED_LOCATIONS: SeedLocation[] = [
  // Receiving / Quarantine Docks
  {
    id: "b0000001-0000-0000-0000-000000000001",
    code: "RCV-DOCK-1",
    name: "Receiving Dock Lane 1 (Quarantine)",
    zone: "ZONE-RCV",
    locationType: "RECEIVING",
    barcode: "LOC-RCV-01",
  },
  {
    id: "b0000001-0000-0000-0000-000000000002",
    code: "RCV-DOCK-2",
    name: "Receiving Dock Lane 2 (Quarantine)",
    zone: "ZONE-RCV",
    locationType: "RECEIVING",
    barcode: "LOC-RCV-02",
  },

  // Inspection Bays
  {
    id: "b0000001-0000-0000-0000-000000000003",
    code: "INSP-BAY-A",
    name: "Inspection Station Alpha (Screens/OLED)",
    zone: "ZONE-INSP",
    locationType: "INSPECTION",
    barcode: "LOC-INSP-A",
  },
  {
    id: "b0000001-0000-0000-0000-000000000004",
    code: "INSP-BAY-B",
    name: "Inspection Station Beta (Batteries/Power)",
    zone: "ZONE-INSP",
    locationType: "INSPECTION",
    barcode: "LOC-INSP-B",
  },
  {
    id: "b0000001-0000-0000-0000-000000000005",
    code: "INSP-BAY-C",
    name: "Inspection Station Gamma (Complete Devices)",
    zone: "ZONE-INSP",
    locationType: "INSPECTION",
    barcode: "LOC-INSP-C",
  },

  // Available Storage Bins (Restocked Available Stock)
  {
    id: "b0000001-0000-0000-0000-000000000006",
    code: "BIN-A01",
    name: "Storage Aisle A - Bin 01 (iPhone OLED)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-A01",
  },
  {
    id: "b0000001-0000-0000-0000-000000000007",
    code: "BIN-A02",
    name: "Storage Aisle A - Bin 02 (Galaxy OLED)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-A02",
  },
  {
    id: "b0000001-0000-0000-0000-000000000008",
    code: "BIN-A03",
    name: "Storage Aisle A - Bin 03 (Pixel Screens)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-A03",
  },
  {
    id: "b0000001-0000-0000-0000-000000000009",
    code: "BIN-B01",
    name: "Storage Aisle B - Bin 01 (iPhone Batteries)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-B01",
  },
  {
    id: "b0000001-0000-0000-0000-000000000010",
    code: "BIN-B02",
    name: "Storage Aisle B - Bin 02 (Samsung Batteries)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-B02",
  },
  {
    id: "b0000001-0000-0000-0000-000000000011",
    code: "BIN-C01",
    name: "Storage Aisle C - Bin 01 (Charging Ports)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-C01",
  },
  {
    id: "b0000001-0000-0000-0000-000000000012",
    code: "BIN-C02",
    name: "Storage Aisle C - Bin 02 (Camera Modules)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-C02",
  },
  {
    id: "b0000001-0000-0000-0000-000000000013",
    code: "BIN-C03",
    name: "Storage Aisle C - Bin 03 (Flex Cables)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-C03",
  },
  {
    id: "b0000001-0000-0000-0000-000000000014",
    code: "BIN-D01",
    name: "Storage Aisle D - Bin 01 (Back Glass)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-D01",
  },
  {
    id: "b0000001-0000-0000-0000-000000000015",
    code: "BIN-D02",
    name: "Storage Aisle D - Bin 02 (Complete Devices)",
    zone: "ZONE-STORAGE",
    locationType: "AVAILABLE_STOCK",
    barcode: "LOC-BIN-D02",
  },

  // Repair Benches
  {
    id: "b0000001-0000-0000-0000-000000000016",
    code: "RPR-BENCH-1",
    name: "Rework Technician Bench 1",
    zone: "ZONE-REPAIR",
    locationType: "REPAIR",
    barcode: "LOC-RPR-01",
  },
  {
    id: "b0000001-0000-0000-0000-000000000017",
    code: "RPR-BENCH-2",
    name: "Rework Technician Bench 2",
    zone: "ZONE-REPAIR",
    locationType: "REPAIR",
    barcode: "LOC-RPR-02",
  },

  // Vendor Return Staging Area
  {
    id: "b0000001-0000-0000-0000-000000000018",
    code: "VND-RETURN-STAGING",
    name: "Vendor Return Outbound Staging Lane",
    zone: "ZONE-VND-RTM",
    locationType: "VENDOR_RETURNS",
    barcode: "LOC-VND-RET",
  },

  // Secure Scrap Cage (Requires Authorized Scrap Approver)
  {
    id: "b0000001-0000-0000-0000-000000000019",
    code: "SCRAP-CAGE-01",
    name: "Secure Locked Scrap Cage (Condemned)",
    zone: "ZONE-SCRAP",
    locationType: "SCRAP",
    barcode: "LOC-SCRAP-01",
  },

  // Outbound Shipping Docks
  {
    id: "b0000001-0000-0000-0000-000000000020",
    code: "SHIP-STAGE-01",
    name: "Outbound Shipping Dock Packing Lane 1",
    zone: "ZONE-SHIP",
    locationType: "SHIPPING_DISPATCH",
    barcode: "LOC-SHIP-01",
  },
];
