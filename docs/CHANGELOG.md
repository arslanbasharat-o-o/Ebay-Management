# Changelog

## 1.2.8 — 2026-11-16

### Fixed

- Propagate user name and email through dashboard layout authorization context so the topbar cleanly displays user identity across all dashboard routes instead of defaulting to generic role labels.
- Include items with RMA supplier-return and scrap history in the inventory feed when on-hand balances reach zero.
- Add dedicated Supplier Return and Disposal filter views to the inventory management screen.
- Standardized native dropdown styling and replaced the return form's browser validation popup with inline errors and highlighted invalid fields.

## 1.2.7 — 2026-11-16

- Replaced fixed-height dashboard plots with compact, translucent account bars and a next-step breakdown. Exact counts remain visible on mobile, and the charts respect reduced-motion preferences.

## 1.2.6 — 2026-11-16

### Fixed

- Return intake validates that a selected catalog product matches the submitted item ID and accepts the full supported catalog ID length. Manual lines remain available, and catalog failures show an error when selecting an existing product.
- Return disposition and reports now apply account and work-area scope to the affected queries.
- Marking all notifications as read affects only the signed-in user.
- Listing edits preserve an existing price when the field is blank, respect price permissions, and ignore stale responses when switching products. Malformed listing IDs return a validation error.
- Inventory adjustments prevent the generic move and remove workflow from leaving serialized units behind.
- Saved filters survive navigation but are cleared at sign-in and sign-out to avoid carrying selections across accounts on shared workstations.

### Changed

- Removed local UI captures and temporary build artifacts from the checkout. Added ignore rules to keep them out of Git and deployment images.
- Updated the deployment runbook to apply migrations from the release image before replacing the running app.
- KVM4's first-admin bootstrap uses the same versioned image as the web service.

## 1.2.5 — 2026-11-15

### Changed

- New shipment: pick items from inventory, with available stock shown, instead of typing an item ID, and add several items to one shipment.

## 1.2.4 — 2026-11-15

### Fixed

- Presigned storage uploads: stopped signing an empty-body checksum that made every browser upload fail.
- Duplicate tracking numbers: exact-match lookup (a `%` or `_` could enumerate every return) capped at 10 results, and the warning only lists returns the requesting user may see.
- Listings: saving an existing listing no longer erases its eBay item number or price, and an explicit price still requires the price permission.
- Return status changes: users with all-account access are no longer blocked by account assignments, and moving to processing or completed always requires the approved, executed next steps.
- Disposition: rejection no longer requires scrap authority, the scrap check now runs only on approval, and stock-ledger errors return their real status instead of 500.
- Supplier-return recommendations no longer preselect a channel the screen can't submit.
- Admin deactivate and two-step reset now match emails case-insensitively.
- Accounts and work areas report duplicate names, codes, and barcodes as 409 instead of 500.
- Shipments and dispositions surface inventory-ledger errors as their real status code.
- Dispatching a shipment no longer overwrites its creation idempotency key.
- Aging report measures time in the current status from the status history instead of any edit, and only lists open returns.
- Team activity applies the selected date range and account scope, and counts only dispatched shipments.
- Account summary keeps accounts with no returns in the selected range.
- Return-reasons ordering matches its distinct return count; restock and scrap exports no longer overwrite a column with duplicate "Completed" headers.
- Report date presets use the local date instead of UTC.
- Disposition: each non-serialized line's stock now leaves the dock that actually received it, and a line can no longer claim another return's serialized units.
- Notifications: read state is tracked per user, so one manager reading a shared notification no longer hides it from everyone else.
- Search: later result pages no longer come back empty, and a page past the end shows the last page instead of "nothing matched".
- Account profile: changing your own display name no longer revokes your session on the next check.
- Reports: shipment history and dispatch log now respect the selected eBay account, and CSV exports keep every column when two columns share a label.
- Quantity fields can be cleared before typing a new number, and lowering a received quantity no longer discards serial numbers already entered.
- The shipment screen no longer replaces itself with a loading skeleton after every scan, pick, pack, or dispatch.
- Check-in search now says when a scanned or typed number isn't in the current queue instead of doing nothing.
- The add-user dialog opens blank, and approve and reject show their own progress labels.
- Inventory movement numbers are derived from the movement's ID, so two movements can no longer collide.
- Password changes now require the same 12-character minimum as account creation and are written to the audit log.
- An administrator editing only a user's name no longer signs that user out, and renaming an account or work area into a duplicate reports a conflict instead of a server error.
- Global search no longer shows supplier-return matches from work areas the user isn't assigned to.

## 1.2.3 — 2026-11-15

### Changed

- Removed the blue focus highlight on text fields across the app; focused fields keep a plain neutral border.
- Renamed the inventory catalog identifier from "SKU"/"Item code" to "Item ID" throughout the interface.

## 1.2.2 — 2026-11-15

### Added

- Added a shared timestamp formatter so invalid dates render a fallback instead of crashing return lists, return details, timelines, and notifications.

### Changed

- Replaced blocking alert dialogs on the shipment screen with inline error messages.
- Removed fixed column widths from the return, receiving, and report tables so long values wrap instead of forcing horizontal scroll.
- Matched the sticky first-column shading to the zebra row background.

### Fixed

- Returned the inspection engine's real status code for inspection failures instead of always 400.
- Allowed warehouse staff to accept returns without requiring eBay account view permission.
- Validated account creation input with the shared schema and read the current Zod error shape.
- Ran return-status transitions through permission and scope checks in the disposition and inspection engines.
- Revoked all other sessions when a password is changed while keeping the current session signed in.
- Validated work-area type and zone against the allowed values.
- Restricted storage presign attachments to the shipment's assigned locations and corrected the account-scope check.
- Enforced return read scope on the legacy receiving route and its reopen path.
- Created a return, its label attachment, and the label link in a single transaction.
- Limited report account filtering to users without all-account access; users with no assignments now see no rows.
- Scoped the inspection queue to accounts the user can read.
- Scoped the active-return count on the system status endpoint.
- Stopped the inventory receipt area from showing "no available stock area" while still loading.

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
