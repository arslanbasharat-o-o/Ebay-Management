export interface SeedVendor {
  id: string;
  vendorName: string;
  vendorCode: string;
  contactPerson: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  rmaPolicyNotes: string;
}

export const SEED_VENDORS: SeedVendor[] = [
  {
    id: "f0000001-0000-0000-0000-000000000001",
    vendorName: "Apex Display Technologies Ltd",
    vendorCode: "VND-APEX",
    contactPerson: "Wilson Zhang",
    contactEmail: "returns@apexdisplays.com",
    contactPhone: "+1 (555) 234-5678",
    address: "1042 Industrial Pkwy, San Jose, CA 95131",
    rmaPolicyNotes:
      "30-day RMA window for DOA digitizers. Original serialized flex cable stamp required.",
  },
  {
    id: "f0000001-0000-0000-0000-000000000002",
    vendorName: "VoltMax Battery Corp",
    vendorCode: "VND-VOLT",
    contactPerson: "Sarah O'Reilly",
    contactEmail: "rma@voltmaxcorp.com",
    contactPhone: "+1 (555) 345-6789",
    address: "500 Energy Blvd, Austin, TX 78701",
    rmaPolicyNotes:
      "90-day warranty against capacity degradation below 80%. UN3480 hazmat packing required for returns.",
  },
  {
    id: "f0000001-0000-0000-0000-000000000003",
    vendorName: "Shenzhen Precision Micro-Electronics",
    vendorCode: "VND-SHEN",
    contactPerson: "Li Wei",
    contactEmail: "support@szprecision.cn",
    contactPhone: "+86 755 8300 1234",
    address: "Block B, High-Tech Industrial Park, Nanshan, Shenzhen, China",
    rmaPolicyNotes:
      "Batch returns minimum 50 units for flex cables and charging ports. Credit memo issued within 14 business days.",
  },
  {
    id: "f0000001-0000-0000-0000-000000000004",
    vendorName: "OmniSensor Optical Supply",
    vendorCode: "VND-OMNI",
    contactPerson: "Karen Lindqvist",
    contactEmail: "returns@omnisensor-optics.com",
    contactPhone: "+1 (555) 456-7890",
    address: "720 Photonics Way, Rochester, NY 14623",
    rmaPolicyNotes:
      "Camera sensor returns require optical bench test log attachment. Anti-static shielding mandatory.",
  },
];
