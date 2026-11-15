# Changelog

## 1.2.1 — 2026-11-15

### Added

- Added a confirmation-guarded Admin control for archiving completed or cancelled returns, preserving audit history and recording linked stock removal through the inventory ledger.

## 1.2.0 — 2026-11-15

### Added

- Added catalog-backed eBay prices to return lines, optional manual prices for unlisted items, and role-restricted unit cost and price management.
- Added a stock receipt flow for adding catalog products directly to available warehouse stock.
- Added an Admin-only archive flow for completed test returns that reverses active stock through the append-only ledger and preserves audit history.

### Changed

- Kept archived test returns out of standard queues, dashboards, reports, and global search.
- Clarified grouped work-area status and kept location codes visible when multiple workflows share a physical area.
- Kept the KVM4 service version in sync with the app release.
- Browser-facing signed storage URLs can use a public RustFS hostname while server operations stay on the private Docker endpoint.
- Added a dedicated Caddy storage route with app-origin CORS handling and a unique Compose project-name requirement for shared hosts.
- Standardized the documented package-manager and Vitest versions with the checked-in toolchain.
- Centralized the RMA transition matrix alongside the canonical RMA statuses.
- Centralized inventory movement contracts and derive serialized-unit transitions from them.
- Added explicit receiving, inspection completion, disposition approval, and shipment state contracts.
- New RMA line items default to serialized tracking; migration `0004_mandatory_serial_tracking.sql` updates the database default for new rows.
- Reorganized dashboard overview rendering into a dedicated component and replaced inline chart colors with CSS tokens.

### Fixed

- Fixed stale dashboard counts linking to empty views by passing the selected status filter into the destination queue.
- Fixed notification settings persistence and workflow notification delivery for in-app alerts.
- Fixed inventory and RMA screens to show saved item prices and distinguish item costs by permission.
- Prevented restore validation from dropping or overwriting an existing database; it now refuses an existing test target and only drops the database created by that run.
- Allowed the app CSP to load private storage objects and upload directly to the browser-reachable storage origin.
- Added intrinsic image dimensions and a spoken name to the receiving photo removal control.
- Require receiving closure before continuing an RMA that is already in inspection.
- Require completed inspections for all received lines before proposing or approving disposition.
- Reject conflicting replays of inventory idempotency keys.
- Validate inventory movement types, state pairs, and reference types before ledger writes.

## 1.1.0 — 2026-11-15

### Changed

- Removed the dashboard's inspection and disposition shortcut buttons.
- Shortened search placeholders across the app to avoid clipped text.
- Persisted inspection work-area assignments and return them in the inspection queue.
- Added audit-logged Admin overrides for inspector and proposal self-approval checks.
- Added authorized edit controls for return details, eBay accounts, suppliers, and work areas.
