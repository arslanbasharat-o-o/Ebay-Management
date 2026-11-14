# Changelog

Changes are grouped under **Unreleased** until a version is tagged and deployed.

## Unreleased

### Changed

- Centralized the RMA transition matrix alongside the canonical RMA statuses.
- Centralized inventory movement contracts and derive serialized-unit transitions from them.
- Added explicit receiving, inspection completion, disposition approval, and shipment state contracts.
- New RMA line items default to serialized tracking; migration `0004_mandatory_serial_tracking.sql` updates the database default for new rows.
- Reorganized dashboard overview rendering into a dedicated component and replaced inline chart colors with CSS tokens.

### Fixed

- Require receiving closure before continuing an RMA that is already in inspection.
- Require completed inspections for all received lines before proposing or approving disposition.
- Reject conflicting replays of inventory idempotency keys.
- Validate inventory movement types, state pairs, and reference types before ledger writes.
