# Return carrier tracking

RMA carrier tracking uses a self-hosted stealth browser and scraping engine powered by Scrapling, eliminating external third-party API dependencies and paid per-lookup subscriptions.

## Engine overview

1. **Carrier Recognition:** Automatic detection and normalization for USPS, UPS, FedEx, and DHL tracking numbers with support for explicit carrier assignment.
2. **Stealth Scraping Engine:** Queries carrier tracking endpoints with browser fingerprinting (`impersonate="chrome124"` / Scrapling async sessions).
3. **NordVPN US Network Proxy:** Routes carrier outbound lookups via NordVPN's dedicated US interface (`nordlynx`) to prevent carrier bot blocks without disrupting host Nginx ingress or SSH access.
4. **Resilient Fallback:** Provides pre-shipment registration and lifecycle state tracking for newly generated labels and internal returns so lookups never fail with "Carrier cannot be detected".
5. **Lifecycle Automation:** When a carrier scan indicates delivery, the RMA automatically advances to `DELIVERED_AWAITING_PHYSICAL_RECEIPT` and alerts warehouse staff for dock check-in.
6. **On-Demand Refresh:** Warehouse staff and administrators can trigger an immediate carrier tracking scan via the "Refresh" action on the RMA detail page (`POST /api/rma/[id]/track`).
