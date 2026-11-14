# Changelog

Changes are grouped under **Unreleased** until a version is tagged and deployed.

## Unreleased

### Changed

- Browser-facing signed storage URLs can use a public MinIO hostname while server operations stay on the private Docker endpoint.
- Added a dedicated Caddy storage route with app-origin CORS handling and a unique Compose project-name requirement for shared hosts.
- Standardized the documented package-manager and Vitest versions with the checked-in toolchain.
- Centralized the RMA transition matrix alongside the canonical RMA statuses.
- Centralized inventory movement contracts and derive serialized-unit transitions from them.
- Added explicit receiving, inspection completion, disposition approval, and shipment state contracts.
- New RMA line items default to serialized tracking; migration `0004_mandatory_serial_tracking.sql` updates the database default for new rows.
- Reorganized dashboard overview rendering into a dedicated component and replaced inline chart colors with CSS tokens.

### Fixed

- Prevented restore validation from dropping or overwriting an existing database; it now refuses an existing test target and only drops the database created by that run.
- Allowed the app CSP to load private storage objects and upload directly to the browser-reachable storage origin.
- Added intrinsic image dimensions and a spoken name to the receiving photo removal control.
- Require receiving closure before continuing an RMA that is already in inspection.
- Require completed inspections for all received lines before proposing or approving disposition.
- Reject conflicting replays of inventory idempotency keys.
- Validate inventory movement types, state pairs, and reference types before ledger writes.
