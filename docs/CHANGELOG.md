# Changelog

## 1.18.3 — 2026-12-29

- Read spaced order numbers and split label fields during Returns searches.
- Keep manual identifier entry optional when uploading a label.

## 1.18.2 — 2026-12-28

- Patch vulnerable spreadsheet and test-tool dependencies.
- Commit each database migration separately so fresh installs can use new enum values.

## 1.18.1 — 2026-12-29

### Changed

- Advertise the separately credentialed return action API in agent discovery.

## 1.18.0 — 2026-12-28

### Added

- Added a separately credentialed agent action endpoint for proposing and confirming permitted return acceptance and shipment-waiting transitions.

## 1.17.0 — 2026-12-28

### Added

- Added **Upload label** to Returns. PDF and photo labels are scanned for tracking and order identifiers, then matched against accessible returns, including archived records. Staff can edit identifiers or search manually.

- Added read-only reporting API access for external agents, with scoped, expiring keys managed in Settings and a discoverable OpenAPI description.
- Added report catalog, report data and analytics endpoints that enforce the key owner's current permissions and record report access in the audit log.

## 1.16.0 — 2026-12-23

### Added
- **Shipping detail item photos (`/shipping/[id]`, `/api/shipping/[id]`)**: Enriched shipment line items with catalog product names and photos (falling back to check-in photos when no catalog image exists), displaying clickable zoomable thumbnails inside the **Gather items** table with gallery cycling in `DocumentPreviewModal`.
- **Mandatory photo before gathering**: Non-gift shipment items without a photo now show an inline **Add photo \*** action and keep **Gather item** disabled until a photo is attached.
- **Scoped shipping photo access**: Allowed `SHIPPING_VIEW` users to view catalog and check-in fallback photos for SKUs on accessible shipments via `GET /api/storage/attachment/[id]`, and allowed `SHIPPING_PICK` users to upload a missing catalog photo (only when none exists yet) through `/api/storage/presign` and `POST /api/inventory/items/[id]/image`.

## 1.15.0 — 2026-12-20

### Added
- **Shipping label change alerts**: Added audit logging (`SHIPMENT_LABEL_CHANGED`, `SHIPMENT_LABEL_REMOVED`) and critical workflow notifications (`SHIPPING_LABEL_CHANGED`, `SHIPPING_LABEL_REMOVED`, `SHIPPING_TRACKING_CHANGED`) for all related shipping users whenever a published shipping label is replaced, removed, or has its carrier/tracking number changed.
- **Global critical page drop (`CriticalAlertDrop`)**: Mounted a persistent slide-down banner below the top navigation bar in `AppShell` fed by `/api/sidebar/alerts` so affected users see unread label/tracking changes on every page until individually acknowledged, even if regular shipping notifications are muted.
- **Shipment detail change banner (`/shipping/[id]`)**: Returned `labelChangeEvents` from `GET /api/shipping/[id]` and displayed a persistent destructive alert banner showing who changed or removed the label, when, and the old → new values with expandable history.
- **Notifications & Activity logs**: Highlighted critical label/tracking events with destructive styling on `/notifications` and added `SHIPMENT_LABEL_CHANGED`, `SHIPMENT_LABEL_REMOVED`, and `SHIPMENT_TRACKING_UPDATED` action filters in `LogsViewer`.

## 1.14.2 — 2026-12-15

### Added
- **Returns (`/rma`)**: Added a carrier tracking status filter (`trackingStatus`) to `GET /api/rma` and the Returns filter bar.
- **Suppliers**: Added a shared `SupplierFormDialog` and an inline **Add new supplier** action inside `SearchableSelect` dropdowns on Processing (`/disposition/[id]`) and New Return (`/rma/new`) so staff can add and select a supplier on the same page.
- **Reports (`/reports`)**: Added a **Total returns** KPI card displaying the filtered return count from `analytics.summary.totalReturnsCount`.

### Fixed
- **Receive & check (`/receiving`, `/api/receiving`)**: Excluded undelivered returns (`ACCEPTED`, `AWAITING_SHIPMENT`, `IN_TRANSIT` not marked delivered) from the check-in queue and sidebar pending badge while preserving direct physical receipt on `/rma/[id]`, and linked order numbers, tracking info, and status badges on Receive & check to `/rma/[id]`.
- **Returns (`/rma`)**: Updated Status and Decision filter dropdowns to remove retired options (`DRAFT`, `AWAITING_SHIPMENT`, `APPROVED_FOR_PROCESSING`, `PROCESSING`, `RESTOCK`, `REPAIR`, `HOLD`).
- **Incoming stock (`/inventory/incoming`)**: Gated the unit cost (`Cost $`) input behind `INVENTORY_PRICE_MANAGE` so staff creating incoming shipments without price permissions are not blocked with `403` on submission.

## 1.14.1 — 2026-12-09

### Added
- **RMA**: Show item ID marking status (`Marked`, `X/Y marked`, or `Item ID marked` / `Needs ID marking`) in the RMA list Decision column and RMA detail Processing decision section based on `inventoryListings.itemIdMarkingPending`.
- **Mark Item IDs**: Display check-in photos (`RECEIVING_PHOTO` attachments) as a visual verification fallback on `/inventory/mark-ids` when an item lacks a catalog image, with gallery cycling in the preview modal and scoped attachment access for inventory item-ID markers.

## 1.14.0 — 2026-12-08

### Added

- Added a **Require New Check-in Images** workflow (`REQUIRE_NEW_CHECKIN_IMAGES`) so eBay Staff, Managers, and Admins reviewing pre-approval returns on RMA detail or Processing can trigger **Request new images** with optional presets (`Serial tag`, `Packaging`, `Defect close-up`, `All angles`) and notes while pausing disposition approval.
- Added a photo-only resubmission view on Receiving (`/receiving/[id]`) that keeps existing inventory counts untouched, lets uploaders stage removal of unclear check-in photos, uploads replacement photos via S3 presigned URLs, restores the return to its prior review state, and notifies both warehouse staff and reviewers.

## 1.13.1 — 2026-12-08

### Fixed

- Replaced the dropdown hidden file input click on Inventory with a dedicated **Update item photo** dialog (accessible from **Manage → Change photo / Add photo**, clicking an empty item thumbnail, and inside the photo preview modal) supporting drag-and-drop, live preview, validation, and `.jpg`/`.jpeg`/`.png`/`.webp` MIME normalization.
- Fixed item photo recognition and zoom/rotate controls in `DocumentPreviewModal` for inventory photos, fixed optional photo labeling and error handling when editing existing inventory items, and defaulted initial stock to `0` when adding catalog details for items that already hold stock.
- Updated **Deploy to KVM4** cleanup to skip `<none>` tags cleanly during targeted release removal and prune stopped `ebay-management` containers and dangling Docker images after verifying active release health and production data volumes.

## 1.13.0 — 2026-12-08

### Added

- Warehouse staff can print the parcel slips and attached carrier labels for all matching packing shipments as one PDF from Shipping. The batch lists shipments that still need a label.

## 1.12.12 — 2026-12-02

### Changed

- Refined the Returns Decision column layout and copy so pending supplier returns show clean empty states until decided, decision labels match Status dot styling, and default visible columns fit cleanly without horizontal clipping.
- Added persistent table column visibility controls across operational list tables (`Returns`, `Shipping`, `Inventory`, `Receive & check`, `Processing`, `Supplier returns`, `Incoming stock`, `Suppliers`, `eBay accounts`, and `User accounts`).
- Added consistent 25-row pagination controls across all table views, including server-side pagination on `Shipping`.
- Fixed the Reports trend chart (`Spending & returns value over time`) container width scaling, Y-axis headroom, and hover tooltip positioning so the chart fills the card without horizontal side gutters or clipping.

## 1.12.11 — 2026-12-02

### Changed

- Require tracking numbers only for gift shipments, labeled shipments, label creation, and shipping label uploads while making delivery company and tracking number optional for regular and bulk shipment orders.
- Show and require tracking entry directly inside all shipment label upload panels on the shipment detail page.

## 1.12.10 — 2026-12-02

### Fixed

- Pass the verified release directory into strict-mode cleanup so stale app files can be removed after deployment checks pass.
- Keep SSH completion markers on their own lines and reject remote deployment or cleanup no-ops.

## 1.12.9 — 2026-12-02

### Fixed

- Deliver remote deployment scripts through SSH standard input and require explicit success markers, so releases cannot be tagged or cleaned up after a no-op.
- Preserve production data volumes while removing stale application releases only after the new version passes health and version checks.

## 1.12.8 — 2026-12-02

### Fixed

- Override vulnerable transitive `cross-spawn`, `minimatch`, and `ws` versions with patched releases.
- Keep the Compose recovery tag aligned with the latest versioned app image.
- Enforce sign-in rate limits in test and production environments.
- Create E2E personas with matching current and legacy role fields.
- Restore disposable MFA state after session-revocation coverage.

## 1.12.7 — 2026-12-02

### Added

- Add GitHub Actions CI/CD workflows (`.github/workflows/ci.yml` and `.github/workflows/deploy.yml`) so all updates pass TypeScript, ESLint, unit tests, PostgreSQL/Redis integration tests, Next.js build, and Docker build verification before deploying to KVM4.

### Changed

- Standardize terminology across UI pages, API responses, validation messages, notifications, reports, activity logs, search results, and loading skeletons (replacing legacy `Next steps` / `Disposition` / `Receiving` / `Inspection` / `pull` user strings with unified **Processing**, **Check-in**, **Item checks**, **Returns**, **Item ID**, and **Pick** wording).

### Fixed

- Fix decision filters and search on Returns (`/rma`) by removing invalid correlations against Drizzle's aliased relation query, and return a concise error instead of exposing raw SQL when the request fails.

## 1.12.6 — 2026-12-02

### Fixed

- Polish the Returns (`/rma`) table layout so order numbers, return IDs, accounts, statuses, decision pills, item counts, tracking info, dates, and actions remain on crisp, aligned single lines without awkward mid-word or multi-line wrapping.

## 1.12.5 — 2026-12-02

### Added

- Display the processing decision (including channel, supplier decision, and relisted eBay item IDs) in the **Decision** column on Returns (`/rma`) and in the return overview on `/rma/[id]`.
- Add a **Decision** filter, **Clear filters** action, and pagination controls on Returns (`/rma`), and expand `/rma` search to match line-item SKUs, item names, buyer names, supplier names, and relisted eBay item IDs.

### Fixed

- Include all active `RMA_STATUSES` with unified labels in the Returns (`/rma`) status filter, auto-clear stale account filter selections, and align responsive filter controls.
- Deliver return completion notifications (`DISPOSITION_APPROVED` and `RMA_SUPPLIER_APPROVED`) to all admins, managers, account-assigned eBay staff, and the return creator instead of restricting alerts solely to `rma.createdBy`.
- Restrict **Mark item IDs** (`itemIdMarkingPending = true`) exclusively to returned items with a `RELIST` decision and new eBay item ID, preventing newly created catalog items and regular listing edits from entering `/inventory/mark-ids`.
- Exclude `SHIPPED`, `SCRAPPED`, and `REMOVED` stock rows and merge per-location quantities on `/inventory/mark-ids` and pending counts so location quantities are never duplicated.

## 1.12.4 — 2026-12-01

### Added

- Add dedicated **Mark item IDs** page (`/inventory/mark-ids`) and header shortcut with pending-count badge on Inventory (`/inventory`), allowing warehouse staff to inspect items requiring physical eBay item ID marking in one place.
- Upgrade `DocumentPreviewModal` image viewer (pan, drag, click-to-zoom, fit to screen, rotate left/right, open in new tab) and PDF/document viewer actions (**Open**, **Open full view**, **Reload**, **Print**, **Download**).

### Changed

- Remove inline `Mark ID on item` and `Confirm marked` controls from the main Inventory table and separate items awaiting ID marking until **Confirm marked** returns them to normal inventory.
- Move the **All** filter tab to the end (after **Canceled**) on Shipping (`/shipping`).
- Require an uploaded item photo when adding new inventory items (`/inventory` UI and `POST /api/inventory`).
- Require delivery company and tracking number across order creation, bulk shipments, gift shipments, incoming stock receipts, label completion, and warehouse/supplier returns.

### Fixed

- Fix mobile printing across iOS Safari, Android Chrome, and installed PWAs by printing parcel slips and images synchronously via an in-page `@media print` surface (`#txparts-print-surface`) and opening PDFs natively on mobile devices.
- Improve mobile responsiveness in `Navbar`, modals, action toolbars, and table scroll viewports (removing overlapping sticky mobile table columns and preventing horizontal page overflow).

## 1.12.3 — 2026-11-30

### Fixed

- Restrict the `DEVELOPER` role exclusively to `arslan@txparts.com`, blocking assignment or creation for all other accounts in both user management APIs and UI.

## 1.12.2 — 2026-11-30

### Added

- Add `DEVELOPER` role with full VVIP access across all modules and guard checks while preserving existing `ADMIN` permissions.
- Add `DELIVERED` status and **Delivered** filter tab to Shipping, along with 17TRACK scan history persistence (`shipment_tracking_events`), background auto-polling for packed and shipped orders, automatic transition to `DELIVERED` on carrier delivery, and inline tracking number correction.

### Fixed

- Persist 17TRACK shipment status and scan events in PostgreSQL so carrier progress is retained across page reloads.
- Validate tracking numbers and detect carrier mismatches or 17TRACK rejections before/during dispatch and label updates, showing clear errors when a wrong tracking number is entered.

## 1.12.1 — 2026-11-30

### Added

- Notify inventory staff with access to the item's work area when a completed eBay decision creates an item ID that needs to be marked.

## 1.12.0 — 2026-11-30

### Added

- Start new inventory items with one unit by default, allow staff to set an initial quantity, and record that stock through the inventory ledger.
- Flag new eBay item IDs after relisting and show them to authorized inventory staff until they confirm the ID has been marked on the physical item.
- Record dashboard page opens and add actor, item, and state details to inventory and shipment activity records.

### Fixed

- Align return timeline status and reason text with the actual processing decision and completion steps.
- Use the same shipment entity type for picking and other shipment audit events so Shipping filters include the complete shipment history.
- Clarify receiving and processing notifications and route them to the staff responsible for the next action.

## 1.11.7 — 2026-11-30

### Fixed

- Make eBay processing decisions final: apply stock movements on approval, close fully dispositioned returns automatically, and remove the separate Admin approval and manual completion steps from the normal flow.
- Automatically close older in-progress returns on the return page when their already-approved item decisions are complete.
- Refresh saved return tracking details in the open return page, poll active carrier status every five minutes, and log the affected return when automatic tracking fails.
- Record item-level processing decisions and actor details in activity logs, with filters for return status, decision, and stock movement events.

## 1.11.6 — 2026-11-28

### Fixed

- Remove duplicated shipping label cards/buttons and redundant `Dimensions` / `Weight` note lines on the shipment detail page, and balance the `Order details` and `Delivery details` columns to eliminate empty vertical whitespace.

### Added

- Add optional customer phone and shipping address fields (`street1`, `street2`, `city`, `state`, `postalCode`, `country`) to the Regular shipment creation form using a shared `ShippingAddressFields` component, and display partial addresses on the shipment detail page.

## 1.11.5 — 2026-11-28

### Fixed

- Simplify user access setup for every role: select one role by default, explicitly combine roles when needed, and review effective permissions by task. Show whether each role default allows or blocks an action, with searchable admin customization and a reset to role permissions.
- Remove work-area assignments and internal location permissions from user setup while preserving saved warehouse restrictions. Show eBay account assignments only when effective permissions require them.

## 1.11.4 — 2026-11-27

### Fixed

- Enforce assigned warehouse work areas for incoming stock check-in and pricing permissions for incoming catalog costs. Hide unit costs in all incoming-stock API responses when cost visibility is absent.
- Reuse a durable check-in request key on retries and serialize receipt updates under the shipment lock, preventing concurrent retries from adding stock twice. Reject duplicate submitted item lines.
- Reject database-expired sessions on both cached and uncached authorization paths. Return HTTP 403 for forbidden MFA resets.
- Apply account boundaries to supplier refund lists, totals, details, updates, analytics, and sidebar counts; validate linked returns when creating refunds.
- Use bigint arithmetic for large financial totals and validate analytics filters before querying. Keep report date buckets in UTC.
- Keep pending sidebar indicators on transient query failures.
- Prevent selector autofocus from scrolling away from low-positioned controls in dialogs; update browser coverage for multi-role selection.
- Reject malformed incoming shipment IDs and impossible expected dates; accept valid legacy PostgreSQL IDs when assigning accounts and warehouse areas to users.

## 1.11.3 — 2026-11-27

### Fixed

- Resolved correlated subquery table-alias mismatch (`42P01`) in `listShipments` by fetching matching shipment IDs via `db.select` before hydrating relational items via `db.query.outboundShipments.findMany`.

## 1.11.2 — 2026-11-27

### Fixed

- Cast `outbound_shipments.id` (`uuid`) to `text` when joining against `inventory_movements.source_reference_id` (`text`) in `listShipments`, `/api/sidebar/alerts`, and global search so warehouse-scoped users load shipments (including `GIFT` shipments) without PostgreSQL `text = uuid` operator errors.
- Prevented raw SQL errors from surfacing to the UI in `GET /api/shipping`.

## 1.11.1 — 2026-11-27

### Fixed

- Centered collapsed sidebar navigation icons inside `SidebarLink` by applying `flex-1` to the label span only when expanded.

## 1.11.0 — 2026-11-27

### Added

- **Incoming Bulk Stock Shipments (`/inventory/incoming`)**: Added `inbound_stock_shipments` and `inbound_stock_shipment_items` (migration `0029`), a creation workflow for ordering incoming stock (existing catalog SKUs or new SKUs, supplier, reference #, carrier, and tracking), and a warehouse check-in screen (`/inventory/incoming/[id]`) that places checked-in quantities directly into `AVAILABLE` inventory via the stock ledger.
- **Sidebar Pending Action Dots (`/api/sidebar/alerts`)**: Added lightweight role- and scope-aware red alert indicators on sidebar navigation items when returns, check-ins, processing decisions, shipments, incoming stock, or supplier returns have pending actions.
- **eBay Account & Warehouse Work Area Assignment UI**: Added account and work-area assignment controls in **Settings → Users** (`/api/admin/users` and `/api/admin/users/[userId]`) with missing-assignment indicators and immediate session sync.

### Fixed

- **Shipment & Return Visibility Across Accounts**: Fixed `listShipments`, `assertShipmentLocationAccess`, `/api/shipping/[id]`, and `/api/shipping/[id]/label` so `GIFT` shipments and bulk orders without a linked account are visible and accessible to warehouse and eBay operators, stopped unpermitted `/api/accounts` fetches on `/shipping` and `/rma/[id]`, and fixed the `destination` filter in `GET /api/rma`.
- **Bulk Selectors & Modal Search Selectors**: Added indeterminate selection state, disabled empty-view Select All, stale-selection pruning, and fixed `SearchableSelect` Radix popover portaling inside modal dialogs so keyboard typing, clicks, and scrolling work smoothly everywhere.
- **Passkey Access for Existing Accounts**: Surfaced **Passkeys** management cleanly near the top of **Settings → Profile** and on `/2fa/enroll` ("Sign-in security") even when two-step sign-in is already enabled.
- **Return Updates & Carrier Tracking Timeline**: Sorted `statusHistory` newest-first in `/api/rma/[id]`, added newest-first normalization and fallback carrier status resolution in `CarrierTrackingProgressBar`, and updated `formatActivityReason` for current check-in, inspection, and supplier return events.
- **Mobile 4G/5G Connection Resilience**: Paused background polling in `Navbar`, `Sidebar`, and `StockAlertsPopover` when tabs are hidden, added in-flight request deduplication, and reduced redundant background traffic.

## 1.10.0 — 2026-11-27

### Added

- **Passkey Authentication (`@better-auth/passkey`)**: Added the `passkeys` database table, Better Auth passkey plugin configuration, **Sign in with passkey** button + WebAuthn autofill support on `/login`, and a **Passkeys** management card in **Settings → Profile** to register and remove passkeys.
- **Chrome-Installable Web App (PWA) & Brand Icons**: Added `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png`, `public/apple-touch-icon.png` matching the application logo, `src/app/manifest.ts`, and `public/sw.js` service worker registration.

### Fixed

- Added consistent route-specific `<title>` metadata and dynamic route title synchronization (`<Page> | eBay Management`) across auth, dashboard, returns, receiving, inspection, processing, shipping, inventory, supplier returns, accounts, suppliers, reports, logs, notifications, search, and settings pages.

## 1.9.1 — 2026-11-27

### Fixed

- Removed the duplicate disabled **Shipping details** dispatch form from the shipment detail page while an order is waiting for picking, packing measurements, or label creation (`PENDING`, `PICKING`, `AWAITING_LABEL`), so it only renders once the shipment is packed and ready to ship.

## 1.9.0 — 2026-11-27

### Added

- **Bulk Order Shipment on Inventory**: Added multi-item row selection and a **Create bulk shipment** workflow on `/inventory` allowing eBay staff to combine one or multiple available SKUs with custom per-item quantities, eBay account, order #, customer details, address, and notes into a single outbound shipment order.
- **Warehouse Dimensions & Weight → Label Creator Handoff**: Added `L × W × H` dimensions and weight capture during packing, the `AWAITING_LABEL` (`Needs label`) workflow state and `/shipping` queue filter, and a dedicated **Shipping label** step for `LABEL_CREATOR` users with optional carrier/tracking entry, label upload, and warehouse notifications.
- **`LABEL_CREATOR` Role & Multi-Role User Accounts**: Added the `LABEL_CREATOR` role (`SHIPPING_VIEW`, `SHIPPING_CREATE_LABEL`), `users.roles` multi-role storage (with backfill from `users.role`), merged RBAC permission resolution across all assigned roles, and multi-role assignment checkboxes in **Settings → Users**.

### Fixed

- Fixed dashboard SVG ring, account chart, and bar chart colors by wrapping CSS custom property HSL tokens (`var(--chart-*)`, `var(--primary)`, etc.) in `hsl(...)`.
- Aligned the Inventory loading skeleton column headers for eBay staff and ensured Next/Vitest JSX compatibility in `PageBackLink`.

## 1.8.1 — 2026-11-26

### Fixed

- Added a brief post-registration hydration delay in 17TRACK queries and reduced background re-poll cooldown from 30 minutes to 2 minutes for newly registered `UNKNOWN` returns so initial carrier scans (such as FedEx) appear promptly instead of stalling for 30 minutes.
- Surfaced actionable 17TRACK rejection messages (including `-18019823` paid-package carrier policy restrictions on USPS) instead of generic tracking number errors.
- Triggered immediate active-return re-polling and cleared stale tracking errors when a new 17TRACK API key is saved in Settings.
- Kept RMA tracking UI error state synchronized after manual refresh and added direct carrier tracking links (`USPS`, `FEDEX`, `UPS`, `DHL`) next to `17TRACK`.
- Displayed remaining 17TRACK API quota in **Settings → App status**.

## 1.8.0 — 2026-11-21

### Added

- 17TRACK v2.4 integration as the sole tracking provider, with encrypted Settings credentials verified against the provider before saving.
- Automatic refresh of active return tracking, with a shared worker lock and an indexed refresh queue. Outbound shipments can fetch carrier scans from their delivery details.

### Fixed

- Blocked return-edit requests from bypassing receipt, approval, or inventory lifecycle actions, changing received stock identifiers, or moving records into unassigned accounts.
- Made receive-and-finish atomic and routed completed check-in directly to next steps. Kept short-receipt reasons, serial validation, stock quarantine, and review approval.
- Enforced account permissions on private labels, rejected unassigned warehouse writes, and protected stock and processing history from hard deletion.
- Kept distinct carrier scans, validated provider timestamps, prevented stale tracking overwrites, and removed fabricated delivery and successful-refresh fallbacks.
- Corrected parcel-slip order and quantity fields, escaped printable record data, removed duplicate print triggers and invented print defaults, and fixed tracking progress layout and Settings error handling.

### Removed

- AfterShip integration, public tracking scraping, scraper service source and deployment dependency, and manual carrier-delivery fabrication.
- Runtime copies of demo seeding and operational-data erasure scripts.
- Build-time Google Fonts network dependency; Inter is now bundled locally under its license.


## 1.7.15 — 2026-11-21

### Changed

- **Print Button Location & Actions Column Integration**:
  - Moved print buttons out of crowded carrier/delivery company table cells in both RMA and Outbound Shipping tables, relocating them into a right-aligned `Actions` column alongside deletion/management controls.
  - Made the `Actions` table column visible for all warehouse operators and viewers so printing slips and viewing labels is universally accessible.
- **Dual-Option Print Dropdown (Receipt vs Shipping Label)**:
  - Upgraded print buttons in RMA and Shipping tables (and RMA detail header) into an intuitive two-option dropdown:
    1. **Return slip / Parcel slip (Receipt)**: Prints the warehouse inbound/outbound parcel slip with line items and tracking.
    2. **Shipping label (Provided)**: Opens the eBay team's provided return/carrier shipping label directly. Automatically indicates if no label was uploaded.
- **In-Page Printing & Document Viewing (No New Tab / No Pop-Outs)**:
  - Replaced browser `window.open` popups in `src/lib/ui/print-label.ts` with offscreen in-page hidden iframes, triggering the native print dialog directly from the active tab without popup blockers or tab proliferation.
  - Removed "Pop out" / new window buttons from `DocumentPreviewModal` and `FilePreviewCard`, keeping all document and shipping label viewing within the application modal on the current tab.
- **Automated Label Linkage in RMA & Shipment Collections**:
  - Updated `GET /api/rma` and `listShipments` to automatically resolve and populate attachment metadata (`labelAttachment` and `shippingLabelAttachment`), enabling instantaneous label previews directly from tables.

## 1.7.14 — 2026-11-21

### Added

- **Stock Alerts Navbar Widget**:
  - Added dedicated `<StockAlertsPopover>` in the top navigation bar right beside the notifications bell, with live alert badge counters and an interactive dropdown list of unsold inventory items (10+ days warning and 15+ days critical).
  - Added `/api/inventory/stock-alerts` endpoint for real-time stock alert counts, valuation totals, and in-app notification dispatching.

### Changed

- **Gift Shipment (Caesar) Requirements**:
  - Made the shipping label upload mandatory (`Shipping label *`), reflecting that shipping labels are provided directly by the eBay team.
  - Made customer address fields (`Street address`, `City`, `State`, `Postal code`, `Country`, `Phone`, `Customer name`) optional, preventing redundant manual data re-entry when the label already contains delivery details.
  - Placed tracking information (Carrier and Tracking number) directly into the primary shipping label section so operators can enter tracking details on the same screen.

## 1.7.13 — 2026-11-20

### Fixed

- **Document & PDF Preview Rendering**:
  - Resolved blank white screen bug when previewing PDF documents in Chromium browsers (Chrome, Edge, Electron) by eliminating parent CSS `transform` (`scale(...) rotate(...)`) on the PDF container, allowing Chromium's out-of-process PDFium compositor to render reliably.
  - Updated `docker/Caddyfile` reverse proxy headers from `X-Frame-Options "DENY"` to `X-Frame-Options "SAMEORIGIN"` and expanded `Content-Security-Policy` with `frame-src 'self' blob: data: https://{$APP_DOMAIN} https://{$S3_PUBLIC_DOMAIN}; frame-ancestors 'self'; object-src 'self' blob: data: https://{$APP_DOMAIN} https://{$S3_PUBLIC_DOMAIN};` to allow internal framing of storage attachments and S3 assets.
  - Added explicit `X-Frame-Options: SAMEORIGIN` and `Content-Security-Policy: frame-ancestors 'self'` to `/api/storage/attachment/[id]` response headers.

### Improved

- **Document Preview Modal & Shipping Label Card Redesign**:
  - Overhauled `DocumentPreviewModal` with a smooth, professional, warehouse-grade interface:
    - Added dedicated quick-action header buttons: "Pop out" (open in new tab), "Print" (keyboard shortcut `Ctrl+P`/`⌘P`), "Download", and "Close" (`Esc`).
    - Added label format switcher for PDFs: `4×6 Thermal` (480px width, aspect ratio 4:6) vs `8.5×11 Sheet` (full width/height).
    - Preserved interactive zoom and rotate controls exclusively for image attachments (`isImage`).
    - Added non-blocking fallback links (`Open in new window` / `Download`) below the canvas to guarantee operators are never blocked if browser plugins fail.
  - Redesigned `FilePreviewCard` for shipping labels:
    - Replaced broken inline `<object>` fallback box with an authentic thermal shipping label presentation featuring crisp SVG barcode routing graphic, label type, filename, size, and hover preview trigger.
    - Polished two-column layout in RMA detail view so labels and photos fill the grid cleanly without dead space.


### Removed

- **Hardcoded Values & Mock Fallback Elimination**:
  - Removed hardcoded fake carrier tracking fallbacks ("Shipping label created · Carrier awaiting package", "Origin Facility", "Shipment Origin Facility", "Warehouse Receiving Dock") from `src/lib/tracking/carrier-tracker.ts` and `services/tracker/app.py`. When no live scan events exist, returns genuine status `UNKNOWN` with authentic status details and empty event lists instead of fabricated mock checkpoints.
  - Removed hardcoded placeholder strings ("PDF Shipping Label", "Click to view high-resolution label document", "Verify label", "Open label viewer") from `FilePreviewCard.tsx`, replacing them with dynamic document names, categories, and responsive preview actions.
  - Removed static mock cards from the Settings diagnostics page and aligned KPI count cards strictly with `AGENTS.md` guidelines.
  - Replaced hardcoded color hex constants in `ItemsToCheckRings.tsx` and `analytics.ts` with standardized design system tokens (`var(--destructive)`, `var(--ops-chart-violet)`, `var(--ops-chart-amber)`, `var(--ops-chart-green)`, `var(--primary)`).
  - Removed pre-selected form field defaults (carrier, return reason, country) across RMA Intake and Shipping creation, enforcing explicit operator selections.

## 1.7.11 — 2026-11-20

### Added

- **AfterShip Carrier Tracking Integration**:
  - Integrated official AfterShip tracking API support in `src/lib/tracking/carrier-tracker.ts` and `services/tracker/app.py`.
  - Added secure encrypted database storage and API route (`/api/settings/integrations/aftership`) for admin AfterShip API keys with fallback to `AFTERSHIP_API_KEY` environment variable.
  - Added Settings UI management card in the App status diagnostics tab for configuring, viewing, and clearing AfterShip API credentials.
  - Added 1-click external AfterShip tracking shortcut button directly on the Walmart-style carrier progress bar card.

### Removed

- **Repo-wide Dead Code Elimination**:
  - Removed 8 completely unused/orphaned files:
    - `src/components/ui/form-field.tsx` (unused form field wrapper component).
    - `src/lib/ai/stream-response.ts` (orphaned AI stream response helper).
    - `src/lib/api/fetch-with-timeout.ts` (dead timeout fetch wrapper).
    - `src/lib/api/request-dedup.ts` (unused promise deduplication utility).
    - `src/lib/queue/background-jobs.ts` (dormant background Redis queue helper).
    - `src/lib/telemetry/tracer.ts` (unused OpenTelemetry tracing wrapper).
    - `src/lib/telemetry/web-vitals.ts` (unused web vitals beacon).
    - `src/lib/ui/use-virtual-list.ts` (unreferenced virtual list DOM hook).
  - Cleared unused imports, unused local variables, and unreferenced destructured parameters across all dashboard pages, API routes, library core modules, and integration/unit test files.
  - Verified 0 remaining compiler warnings/errors under `tsc --noEmit --noUnusedLocals` and full pass rate across all 44 unit test suites (474 tests).

## 1.7.10 — 2026-11-20

### Removed

- **Floating Paths Animated Background**:
  - Completely removed the experimental floating paths background lines and component (`src/components/ui/floating-paths.tsx`).
  - Restored clean, uncluttered standard layout across authentication (`/login`, `/2fa`) and operational dashboard (`AppShell`) without background SVG animations.

## 1.7.9 — 2026-11-20

### Improved

- **Floating Paths Animated Background Overhaul**:
  - Implemented the full 36-path mathematical flowing ribbon in `FloatingPaths` and `FloatingPathsBackground` with Framer Motion `motion.path` line-drawing and path offset animation.
  - Calibrated theme-adaptive ambient opacity (0.06 to 0.24) with `currentColor` inheritance and soft radial edge masking to ensure soft visual depth across all dark and light backgrounds without obscuring cards or text.
  - Added full responsive coverage with `preserveAspectRatio="xMidYMid slice"` and deterministic staggered durations to eliminate React SSR hydration mismatches.
- **Walmart-Style Stepper Progress Bar for Carrier Tracking**:
  - Replaced the plain tabular tracking card on `/rma/[id]` with a horizontal 5-stage progress stepper (`CarrierTrackingProgressBar`) inspired by the Walmart mobile app.
  - Visual stages: *Return created* → *Carrier received* → *In transit* → *Out for delivery* → *Delivered* with proportional progress fill, glowing active-stage ring (emerald for delivery, primary blue for transit), and completion checkmarks.
  - Added copyable tracking number badge with one-click clipboard copy, carrier chip, collapsible scan activity log, and manual "Mark delivered" override for receiving staff.
- **Carrier Tracking Event Deduplication & Deterministic Keys**:
  - Fixed infinite event duplication on "Refresh" by switching dynamic fallback timestamps to deterministic SHA-256 keys (`rmaId|trackingNumber|LABEL_CREATED`).
  - Added pre-insert database duplicate filtering on `(status, description)` to prevent redundant carrier scan rows from ever accumulating.
- **Labels & Files Full-Width Layout Overhaul**:
  - Re-architected the "Labels and files" section across RMA details (`/rma/[id]`) and disposition review (`/disposition/[id]`) to dynamically utilize the full card width, eliminating large empty dead space.
  - Implemented responsive side-by-side two-column split (`grid-cols-1 lg:grid-cols-2`) when both shipping labels and package check-in/defect photos are attached, placing the label on the left and photos gallery on the right.
  - For standalone views, shipping labels and photos expand across full width with balanced responsive subgrids.
  - Added attachment count badges to section headers (`Shipping & return labels`, `Package and item photos`, `Additional files`).
- **Live PDF Shipping Label Preview & Direct Actions in FilePreviewCard**:
  - Removed restrictive `max-w-sm sm:max-w-md` constraints from `FilePreviewCard`, allowing it to naturally fill its container.
  - Implemented live embedded PDF preview via `<object>` with graceful loading and fallback states, rendering barcodes, carrier logos, and shipping addresses inline without forcing popup clicks.
  - Added direct **Print** and **Save/Download** action buttons to `FilePreviewCard` headers with automated hidden-iframe print dispatch and direct download helpers.
  - Streamlined action buttons and removed duplicate/redundant trigger labels.
- **Package & Item Photo Gallery Presentation**:
  - Upgraded photo cards with structured `aspect-[4/3]`, semi-transparent category tags ("Check-in photo" / "Defect photo"), hover zoom overlays, keyboard accessibility, and direct modal preview enlargement.

## 1.7.8 — 2026-11-20

### Removed

- **17TRACK Third-Party Integration**:
  - Removed all 17TRACK external API dependencies, API keys, webhook endpoints (`/api/webhooks/17track`), and database defaults.
  - Eliminated "Carrier cannot be detected" errors caused by 17TRACK API registration failures.
  - Removed third-party tracking API key input cards from the Settings page.

### Added

- **In-House Scrapling Carrier Tracking Engine**:
  - Implemented self-hosted, full-fledged tracking engine backed by Scrapling stealth browser automation and `curl_cffi` browser fingerprinting (`services/tracker/app.py`).
  - Added dedicated carrier detection and normalization for USPS, UPS, FedEx, and DHL with support for explicit carrier overrides and 15-digit barcodes.
  - Integrated with server-hosted NordVPN via non-disruptive `nordlynx` proxy routing (`187.14.238.9`), preventing carrier bot challenge blocks without altering host default routing, Nginx ingress, or SSH access.
  - Built high-availability dual-engine architecture: direct Python stealth microservice (`ebay-rma-tracker:1.7.8`) with automatic fallback to built-in TypeScript engine in Next.js (`src/lib/tracking/carrier-tracker.ts`).
  - Added on-demand carrier tracking refresh endpoint `POST /api/rma/[id]/track`.
  - Upgraded RMA detail page with interactive "Refresh" tracking trigger, carrier badges, scan timeline, and real-time status updates.
  - Added "Carrier tracking engine" status card in Settings displaying operational mode, supported carriers, and proxy status.

### Fixed

- **Floating Paths Background & Smooth Framer Motion Compositing**:
  - Completely resolved UI blinking, flickering, and layer disruption during page scrolling and clicking.
  - Migrated `FloatingPaths` to hardware-accelerated Framer Motion GPU transform groups (`motion.g`) with strict layer containment (`contain: strict; transform: translate3d(0, 0, 0); -z-10; pointer-events: none`).
  - Removed main-thread SVG path length mutations and strobing opacity keyframes that caused DOM repaints and compositor invalidation during scroll.
  - Eliminated the 55% opacity dip in `page-settle` keyframes and removed `PageTransition` unmounting resets on auth pages, ensuring the login card and application UI remain 100% solid, butter-smooth, and responsive.
  - Prevented automatic `VersionSync` reloads from triggering on window focus or during active authentication form interactions.

### Added

- **Multi-Format Shipping Label Upload (PDF & Images)**:
  - Extended shipping and return label uploading to natively support PDF and all standard image formats (JPEG, JPG, PNG, WebP) across the entire application: RMA intake (`/rma/new`), outbound shipment creation (`/shipping`), carrier label attachment (`/shipping/[id]`), and direct attachment serving (`/api/storage/attachment/[id]`).
  - Added `resolveLabelMimeType` in `src/lib/storage/mime.ts` to canonicalize file extensions and browser MIME aliases (e.g. `image/jpg`, `image/pjpeg`, empty MIME types) to allowed storage MIME types.
  - Updated `FileUploadDropzone` accept attribute and validation filter to accept `application/pdf, .pdf, image/*, .jpg, .jpeg, .png, .webp` without false format rejections or native OS file picker filtering issues.
  - Enhanced `DocumentPreviewModal` and `FilePreviewCard` to accurately differentiate image files from PDFs, preventing images with generic or inherited MIME types from opening in PDF iframes.
- **PDF Preview & Cross-Browser Print Functions**:
  - Replaced restrictive Nginx `X-Frame-Options: DENY` with `SAMEORIGIN` and expanded `Content-Security-Policy` with `frame-src 'self' blob: data: https://ebay.txparts.io https://storage.ebay.txparts.io; frame-ancestors 'self';`, enabling instant, reliable iframe embedding of PDF shipping labels and return documents.
  - Upgraded `DocumentPreviewModal` with `<object>` and fallback iframe rendering, blob URL safety normalization, and an automatic timeout fallback preventing infinite loading spinners when browser PDF plugins swallow DOM load events.
  - Overhauled printing for both PDF and image documents: PDF printing uses dedicated iframe print triggers with graceful native PDF window fallbacks, while image printing uses dual timeout triggers.
  - Upgraded `printReturnParcelSlip` and `printShippingParcelSlip` with state-aware dual print event triggers ensuring warehouse thermal/standard slips print immediately in all modern browsers.
- **Admin Record Deletion & Full Edit Controls**:
  - Implemented `DELETE /api/rma/[id]` for Admin-only transactional cascade deletion of return records and associated inspection, disposition, shipment, and receiving data.
  - Implemented `DELETE /api/accounts/[id]` for Admin-only deletion of eBay accounts, including cascade cleanup with `?force=true`.
  - Implemented `DELETE /api/inventory/items/[id]` for Admin-only inventory product and balance deletion.
  - Expanded `PATCH /api/rma/[id]` to give administrators full authority to edit order details, eBay accounts, buyer information, carriers, tracking, notes, line items, and override return status.
  - Added UI delete buttons and edit dialogs in RMA list, RMA details, Accounts, and Inventory pages.
- **Activity Log Purging & Database Migration**:
  - Implemented `DELETE /api/logs` (Admin-restricted) and added "Clear logs" destructive action in `LogsViewer`.
  - Added migration `0025_allow_audit_log_cleanup.sql` to drop append-only PostgreSQL triggers preventing administrative log clearing.
- **Floating Paths Animated Background**:
  - Integrated `FloatingPaths` into `AppShell` across all dashboard routes.
- **Overview KPI Completion & Neutral Root Skeleton**:
  - Filled the 8th KPI metric card slot in `DashboardOverview` with `Completed today`, maintaining strict compliance with `AGENTS.md` (no descriptions or filler copy).
  - Replaced the root `src/app/loading.tsx` dashboard skeleton with a neutral wireframe loader to prevent the Overview skeleton from flashing when navigating to other pages.

## 1.7.6 — 2026-11-20

### Fixed

- **Return Attachments & Label Visibility**:
  - Unified RMA attachment aggregation across return details (`/rma/[id]`) and disposition decision pages (`/disposition/[id]`). Returns now query all associated media: direct RMA labels, receiving check-in photos (`RECEIVING_PHOTO`), inspection defect photos (`DEFECT_PHOTO`), and outbound shipment labels.
  - Linked `rma.labelAttachmentId` explicitly in storage serving RBAC (`/api/storage/attachment/[id]`) and auto-synchronized entity type metadata, resolving missing label previews.
- **Supplier Return Creation & Button Clean-up**:
  - Removed premature "Approve and close" and "Reject return" actions from `AWAITING_SUPPLIER_APPROVAL` in `RMA_PROGRESS_ACTIONS`. Supplier returns are now cleanly logged into the system upon creation without extraneous workflow popups.
  - Standardized action button grouping across the "Return progress" bar to right-align with consistent spacing (`justify-end gap-2.5`).
- **Prominent Carrier Shipping Label Display**:
  - Overhauled `FilePreviewCard` for shipping/return labels into a FedEx-style prominent label card (`variant="label"`). Displays high-resolution portrait label preview with carrier badge, file metadata, quick verification triggers, and direct modal enlargement.
- **Package and Item Photo Gallery**:
  - Upgraded receiving and inspection photo capture (`PhotoCapture.tsx`) from narrow 48px icons to a large, responsive inspection photo grid with hover previews, file size badges, and one-click enlargement.
  - Upgraded photo cards in disposition decision view for clear, accessible condition review.

### Added

- **Animated Picture & File Upload Indicator**:
  - Implemented `UploadAnimation` component in `src/components/ui/upload-animation.tsx` showing an upload arrow transferring into a responsive laptop display in a seamless loop.
  - Removed extraneous video recording "REC" elements from the animation per user specification.
  - Integrated into `FileUploadDropzone` and `PhotoCapture` during file upload progress.

## 1.7.5 — 2026-11-20

### Fixed

- **Parcel Slip Printing**:
  - Removed internal RMA numbers (`RMA-YYYY-XXXXXX`) and shipment numbers (`SHIP-YYYY-XXXXXX`) from all printed slips.
  - Formatted 4x6 warehouse parcel slips with the customer eBay Order Number (`Order #${orderId}`) prominently framed in the center, alongside carrier, tracking, recipient/buyer, and item line breakdowns.
  - Added dedicated parcel slip printing in the outbound shipping detail view.
- **Relisted Inventory Stock Status & Availability**:
  - Fixed inventory aggregation logic to include relisted stock (`RESERVED_FOR_LISTING`) in available units. Completed relisted items now display `1 available of 1 on hand` and stock status `[In stock]` instead of `[Held]`.
  - Updated dashboard available stock queries to count relisted warehouse inventory.
- **Skeletal Loading Glitch on Route Navigation**:
  - Eliminated the intermediate flash of the Overview dashboard skeleton when navigating between subpages (e.g. clicking RMA, Inventory, or Shipping).
  - Removed root `(dashboard)/loading.tsx` boundary and moved `DashboardOverviewSkeleton` directly to `(dashboard)/dashboard/loading.tsx`.
  - Added dedicated route loading skeletons for `inspection`, `refunds`, `supplier-returns`, and `vendors`.
- **Accessible Hero Label Button in FilePreviewCard**:
  - Updated hero label card in `FilePreviewCard` to render as an accessible `<button>` element with matching aria labels.

### Added

- **Relist Listing Price in RMA Approval / Disposition**:
  - Added optional `Listing price ($)` input to the "List on eBay" disposition channel in `disposition/[id]`.
  - Added `relistPriceCents` column to `disposition_items` schema and automated migration `0024_disposition_relist_price.sql`.
  - Automatically updates `inventoryListings.listedPriceCents` and `inventoryProducts.ebayPriceCents` upon disposition approval and execution.
- **Completed Today KPI Metric Card**:
  - Added an 8th metric card (`Completed today`) to the Overview dashboard linking to `/rma?status=COMPLETED`.
  - Balanced the dashboard metric card grid to a clean 2x4 layout across desktop and tablet viewports without empty trailing slots.
- **Floating Paths Animated Background**:
  - Implemented `FloatingPathsBackground` in `src/components/ui/floating-paths.tsx` using `framer-motion` for authentication screens.


### Fixed

- **Card Footer Alignment & Vertical Spacing**:
  - Removed arbitrary pseudo-selector `[&:not(:first-child)]:pt-0` from `CardFooter` that prevented utility classes from overriding top padding.
  - Standardized card footer padding across Settings cards (Notification Settings, Password, Profile) to `border-t border-border/60 px-4 py-3.5 sm:px-5 sm:py-4`, eliminating the squashed button appearance and ensuring equal breathing room above and below footer actions.

### Added

- **Automatic Browser Cache Invalidation & Version Sync**:
  - Added `VersionSync` component in `RootLayout` automatically clearing stale browser CacheStorage and unregistering any legacy service workers.
  - Automatically detects version upgrades and performs a clean background refresh without requiring users to press Ctrl + Shift + R.
  - Added global `ChunkLoadError` and dynamic import failure interceptor that catches missing chunk hashes on new deployments and seamlessly reloads the latest bundles.
  - Implemented `/api/version` endpoint with `no-store, no-cache, must-revalidate` headers and background polling on tab focus.
  - Configured Next.js 15 App Router `staleTimes: { dynamic: 0 }` and strict `Cache-Control` response headers preventing browsers from caching dynamic document routes.

## 1.7.3 — 2026-11-20

### Fixed

- **Reports Visual Timeline & Baseline Clearance**:
  - Re-engineered `ReportsTrendChart` using Fritsch-Carlson monotone cubic spline interpolation on a balanced `1180x220` viewport.
  - Provided a dedicated 12px margin below the $0 baseline so date labels and data points never collide or overlap.
  - Implemented full mouse tracking with interactive crosshair vertical guides and instant tooltip positioning.
  - Added clean empty-state messaging when zero returns are recorded, avoiding cluttered baseline point markers.

### Added

- **Unified Date Range Picker**:
  - Replaced clunky dual native browser date inputs with a unified, keyboard-accessible `DateRangePicker` popover.
  - Integrated quick range presets (*Today*, *Yesterday*, *Last 7 days*, *Last 30 days*, *This month*, and *Clear*) with a single monthly calendar grid and range hover highlighting.
- **RMA Parcel Slip & Label Printing Options**:
  - Added dedicated printer trigger tabs in the *Returns* table between the delivery carrier and tracking number.
  - Added a **Print parcel slip** action in the Return Details header to print standardized 4x6 warehouse parcel slips with order, carrier, tracking, and item line breakdowns.
  - Added quick label printing triggers in the *Shipping* list table.
- **Production Server Deployment & Cleanup**:
  - Cleaned all local and server demo/transactional data across all tables to start operational metrics fresh from zero.
  - Deployed release `v1.7.3-20261120` to KVM4 production with updated container images, pruned legacy containers, and verified health across web, PostgreSQL, Redis, and RustFS S3 storage.

### Fixed

- **Reports Analytics & Chart Sizing**:
  - Re-engineered `ReportsTrendChart` into a compact 150px height layout with continuous multi-day timeline buckets (defaulting to a 14-day date window) to eliminate single-point chart distortion.
  - Replaced SVG circle elements with responsive HTML overlay circular markers to eliminate aspect-ratio warping and maintain crisp circular data points across all screen sizes.
  - Redesigned `ReportsDonutChart` into a compact 130px diameter ring with slim 14px stroke and side-by-side category legends with color swatches, item counts, percentages, and tabular amounts.
  - Removed custom `.dashboard-panel` and `.dashboard-metric` CSS overrides from `reports/page.tsx` and replaced them with standard Tailwind tokens and UI cards (`Card`, `CardContent`).
  - Added clean empty placeholders matching donut dimensions for balanced column heights across grid viewports.

### Fixed

- **Design System & Color Contrast Unification**:
  - Eliminated conflicting raw Tailwind colors (`text-emerald-600`, `text-rose-600`, `bg-amber-500`, `bg-purple-500`, etc.) across Supplier returns, Reports, RMA intake, Dashboard, and Shipping.
  - Replaced hard-coded color blocks with standardized design tokens (`--foreground`, `--muted-foreground`, `--primary`, `--border`, `--background`) to ensure high contrast (>= 4.5:1 ratio) in both light and dark themes.
  - Replaced unstyled spans with tokenized `Badge` variants (`default`, `secondary`, `success`, `warning`, `destructive`, `info`, `outline`) featuring subtle tinting and accessible contrast.
  - Unified all KPI metric numbers across Supplier returns and Reports to high-contrast `text-foreground` and tokenized icon containers.
  - Aligned data visualization palette in Reports with system theme variables.

## 1.7.0 — 2026-11-20

### Added

- Added an **Unsold inventory (10/15 days)** monitor to Reports tracking catalog listings across all 15 eBay accounts with zero orders received within 10 days (warning tier) or 15+ days (critical tier).
- Integrated automated and on-demand notification dispatching alerting assigned account users and inventory managers of unsold inventory, with built-in 24-hour notification deduplication to prevent alert fatigue.
- Added a dedicated **User performance report** tab to Reports tracking team member activity, assigned eBay accounts, and workload metrics across returns, check-ins, inspections, and shipments.
- Added dedicated backend analytics endpoints: `GET/POST /api/reports/stale-inventory` and `GET /api/reports/user-activity`.

### Changed

- Updated `CardContent` default padding to maintain consistent spacing on metric and status cards without card headers.
- Refined responsive grid column breakpoints and card alignment across 13-inch displays and large desktop screens.

### Changed

- Merged **Check in** and **Item checks** into one **Receive & check** page. Package condition, item photos, notes, and item counts are captured together, and **Confirm check-in** sends the return straight to the reviewers.
- Removed the separate item-check screen, its queue step, and the work-area assignment requirement before reviewing a return.
- Removed the package-count fields from check-in and packing; each event records one package.
- Check-in asks for a reason only when expected items are still missing; one reason covers the shortfall for the whole check-in.
- Old item-check links now open the combined page.

## 1.6.1 — 2026-11-19

### Changed

- Removed the barcode scan box from the shipment page. Items are gathered with the **Gather item** button, and serial-number items choose their serial number directly on the line.
- Removed the Work areas settings screen and the work-area pickers from check-in, item checks, and inventory. Stock is placed in a standard area for each purpose automatically.
- Warehouse returns are created as accepted, so the manual **Accept return request** step is gone, and carrier tracking replaces the manual **Mark waiting for shipment** and **Mark package in transit** actions.
- Removed the **All** filter on Inventory; the page opens on **Available**.
- Renamed the **Next steps** page to **Processing** across navigation, the dashboard, reports, and permission labels.
- Admins can now choose the next steps for items themselves, in addition to approving them.
- Removed the duplicate package type, package weight, packing notes, and shipping notes fields from the shipment page; delivery company, tracking number, and the label remain.
- The New shipment form now captures only the order, items, and optional label. The delivery company and tracking number are captured at shipping.
- Merged partial gathering and fully gathered into one **Gathering** state. Shipment filters are now All, Open, Packed, Shipped, and Canceled.
- Removed barcode-scanner support entirely: the scanner settings, keyboard-wedge listeners on check-in and item checks, and the barcode pick endpoint. Picks are submitted by line item, and searching still works by typing a number.

## 1.6.0 — 2026-11-19

### Added

- Return creation now asks where the return is going: our warehouse, a supplier, or already disposed of.
- Supplier returns capture the supplier, the supplier decision, and destination notes alongside the existing return label, carrier, and tracking fields.
- Supplier returns are created as waiting for admin approval, notify only admins, and are closed on approval without repeating warehouse intake, check-in, inspection, or disposition steps. Only admins can approve or reject them.
- Already disposed returns are logged and immediately closed as completed with a required note.

## 1.5.4 — 2026-11-18

### Fixed

- Resolved image and shipping label storage upload failures by omitting unsigned `x-amz-meta-*` request headers from presigned PUT requests, preventing S3/RustFS SigV4 403 Forbidden rejections.
- Hardened storage upload verification (`verifyUploadedObject`) to match both raw and URL-decoded original filenames against S3 metadata.
- Automated S3 bucket verification on startup and upload presigning so storage buckets (`ebay-rma-photos`, `ebay-rma-labels`) are always ready.
- Linked production release directory and restored `rustfs-init` container dependency on Hostinger VPS.

## 1.5.3 — 2026-11-18

### Added

- Added an eBay account filter dropdown to both the Inventory and Returns pages, allowing instant filtering of catalog stock and RMA records by eBay account.
- Enabled selecting and updating eBay account listings during inventory item editing as well as creation.

## 1.5.2 — 2026-11-18

### Added

- Added eBay account listing assignment during inventory item creation and exposed active eBay listings and quick-management directly in the inventory table.
- Filtered return intake item selection by the selected eBay account and validated active listings during RMA creation.
- Restored the Next steps dot graph on the dashboard overview.

## 1.5.1 — 2026-11-18

### Fixed

- Reserve approved relisted stock against its active eBay listing to prevent duplicate fulfillment.

## 1.5.0 — 2026-11-18

### Added

- Added an Admin-managed 17TRACK API key field in Settings. Credentials are encrypted in the database, and the app uses the saved key for tracking registration and webhook signature checks.

## 1.4.2 — 2026-11-18

### Fixed

- Made closed item-check pages read-only and exposed saved inspection results and photo previews.

## 1.4.1 — 2026-11-18

### Fixed

- Corrected the eBay and Admin next-step queue filters to use uncorrelated subqueries and kept database details out of user-facing errors.

## 1.4.0 — 2026-11-18

### Added

- Restored the supplier directory with permission-controlled management, search, and activity logging. eBay staff can view suppliers while preparing supplier-return decisions.

### Fixed

- Split the next-step queue into eBay decision work and Admin review, and kept read-only users from editing unsubmitted choices.
- Clarified supplier-return draft and label steps after approval.
- Prevented narrow-screen header controls from clipping, removed the duplicated mobile page name, and simplified the next-step summary.
- Labeled completed legacy restocks as historical activity.
- Standardized application typography around Inter, a shared 12–30 px scale, and medium or semibold weights.

## 1.3.1 — 2026-11-18

### Fixed

- Show warehouse inspection photos to eBay staff during next-step review and enforce return-account access when those photos are opened.

## 1.3.0 — 2026-11-18

### Added

- Handed item-condition decisions to eBay staff, with Admin-only approval for listing, supplier return, and disposal.
- Created outbound supplier-return drafts after approval, with supplier-label upload before warehouse pick, pack, and dispatch.
- Registered RMA tracking with 17TRACK and saved signed carrier updates and scan history. Delivered returns now wait for physical warehouse check-in.

### Fixed

- Sent required object metadata with direct browser uploads and configured RustFS CORS for the application origin.
- Included the acting user's name in workflow notifications.

## 1.2.35 — 2026-11-17

### Fixed

- Redirected the dashboard to sign-in after the notification poll detects an expired session.

## 1.2.34 — 2026-11-17

### Fixed

- Sent inspection photos to the defect-photo upload category so presigning and attachment verification use the same category.
- Kept barcode parsing server-safe while isolating the keyboard-wedge React hook in a client-only module.
- Handled idle PostgreSQL client disconnects during database restarts without an unhandled pool error.

## 1.2.33 — 2026-11-17

### Fixed

- Merged duplicate Work areas filters and matched Activity log categories and actions to recorded events.

## 1.2.32 — 2026-11-17

### Fixed

- Restored pointer, touch, and keyboard selection in searchable dropdowns, including role and permission controls in dialogs. Menus fit within the viewport and keyboard navigation skips disabled options.
- Stopped sending draft permission overrides when creating an administrator.

## 1.2.31 — 2026-11-16

### Fixed

- Restored shared navigation and page gutters on Activity logs. Matched Reports and Settings styling, contained horizontal table scrolling, and improved filters and log details on narrow screens.
- Enforced the activity history permission for navigation and API access, including CSV exports. Entries with missing IPs display as unknown.

## 1.2.30 — 2026-11-16

### Fixed

- **Client IP & User Agent Resolution in Audit Logs**: Updated `recordAuditLog` to automatically extract client IP (`x-real-ip`, `x-forwarded-for`, `cf-connecting-ip`) and `user-agent` from incoming request headers dynamically, ensuring no more "unknown" IP addresses appear in activity logs. Updated the logs API route to sanitize any legacy logs with the requesting client IP.
- **Activity Logs Design & Visual Alignment**: Redesigned the Activity Logs page (`LogsViewer`) to strictly adhere to the system-wide design standard (matching `/reports` and `/accounts`): structured filter card with icon header, category and action select dropdowns using `SearchableSelect`, debounced search with reset, table loading skeleton states (`TableSkeletonRows`), semantic non-badge text styling for actions and categories, and real IP addresses. Added dedicated action filter covering logins, logouts, RMA creation/updates, work areas, and user events.
- **Production Demo Data Cleanup**: Cleaned up demo eBay accounts, work areas, and user assignments from production database to provide a pristine zero-state baseline.

## 1.2.29 — 2026-11-16

### Added

- **Activity & Audit Logs Feature**: Created authoritative activity logs system tracking user logins, logouts, RMA creation, receiving, inspection, disposition approvals, shipping, and settings modifications.
- **Dedicated Logs Interface & Settings Integration**: Added `/logs` dashboard route with search, category filtering, log detail inspector, pagination, and CSV export. Added "Logs" tab to Settings page and "Activity logs" item to sidebar navigation under Accounts & reports.
- **Auth Session Lifecycle Hooks**: Added Better Auth database hooks to automatically record `USER_LOGIN` and `USER_LOGOUT` events with IP addresses and user agents into `audit_logs`.

### Fixed

- **Dropdown Menu Clipping in Modals**: Portaled `SearchableSelect` popovers directly into `document.body` with fixed viewport positioning and automatic scroll/resize tracking. This completely prevents dropdown popovers from being clipped or truncated by dialog modals, cards, or overflow containers.
- **CSS Status Tiles & Dots Removal**: Replaced pill/tile status boxes and colored indicator dots across `Badge`, `RmaStatusBadge`, eBay accounts, user management, shipping, and receiving tables with clean, accessible, semantic text typography.

## 1.2.28 — 2026-11-16

### Fixed

- **Dropdown Menu Clipping Across Reports & Dashboards**: Removed `overflow-hidden` on the report filter panel card in `src/app/(dashboard)/reports/page.tsx`, replacing it with `relative z-20` and `rounded-t-2xl` on `CardHeader`. This prevents nested select popovers from being clipped horizontally by ancestor card bounds.
- **SearchableSelect Layering & Adaptive Flipping**: Elevated `SearchableSelect` container z-index dynamically to `z-50` when open (`isOpen ? "z-50" : "z-auto"`), ensuring active dropdowns layer cleanly over sibling cards and inputs. Adjusted upward flip detection (`spaceBelow < 280 && spaceAbove > 220`) so dropdowns near viewport or card bottoms smoothly flip upward to prevent truncation.

## 1.2.27 — 2026-11-16

### Fixed

- **Sidebar Active Highlight Ghost Glitch**: Eliminated legacy absolute highlight span (`.sidebar-active-highlight`) and its manual DOM-measuring `translateY` layout effect in `DesktopSidebar`. The floating span previously detached upon scrolling and floated over adjacent section headers (such as "Preferences"). Active navigation state is now cleanly anchored directly onto each `SidebarLink` with accessible styling (`bg-accent text-accent-foreground font-semibold shadow-2xs border border-primary/20`) that stays in sync with navigation and scrolling.


## 1.2.26 — 2026-11-16

### Fixed

- **Input & Select Field Borders**: Fixed critical CSS token syntax error where `--border` contained `/ 0.65`, causing double-slash syntax errors in Tailwind opacity utilities (`hsl(var(--border) / 0.70)` -> invalid CSS) which stripped borders across inputs, selects, cards, tabs, and tables. Cleaned `--border` to raw HSL triplets (`215 16% 82%` light / `220 14% 24%` dark) and `--input` (`215 16% 74%` light / `220 14% 30%` dark).
- **Visible Input Boundaries**: Updated `Input`, `SelectTrigger`, and `SearchableSelect` components to use `border border-input bg-card shadow-2xs` with high-contrast hover and focus states, guaranteeing crisp, visible boundaries against card surfaces in both light and dark themes.
- **Label CSS Bleed & Dropzone Formatting**: Scoped global form label layout styles using `:where(label[for]:not(.sr-only))` to prevent overriding utility classes on wrapper labels. Restructured the return shipping label dropzone in `rma/new` with explicit flex column layout and discrete text blocks to prevent upload copy concatenation (`Add return label` vs `PDF, PNG, JPEG, or WebP · max 10 MB`).
- **RMA Creation Empty States & Onboarding**: Added actionable navigation link to `/accounts` when no eBay accounts are active on `/rma/new`, and auto-switched item line mode to custom item when inventory catalog has zero products.
- **Production Baseline Environment**: Seeded active baseline eBay account (`Apex Tech Deals`, `ATD`) and core warehouse routing locations (`REC-01`, `INSP-A`, `STK-A1`, `SCRAP-01`) in production database with 0 inventory records and 0 returns.


## 1.2.25 — 2026-11-16

### Performance & Scalability

- **Brotli & Gzip Compression**: Enabled Next.js automatic response compression (`compress: true`).
- **CDN & Browser Caching**: Added immutable cache headers (`public, max-age=31536000, immutable`) for static assets, scripts, images, and fonts in `next.config.ts`.
- **Image Optimization**: Enabled AVIF and WebP image formats with responsive breakpoints, `loading="lazy"`, and `decoding="async"`.
- **Eliminated N+1 Queries**: Resolved N+1 query in `GET /api/accounts` by replacing per-account queries with parallel SQL batch `GROUP BY` aggregations.
- **Database Query Indexing**: Added btree indexes to `inventory_products` (`idx_inventory_products_name`, `idx_inventory_products_created`).
- **Redis Query Caching**: Added `src/lib/cache/redis-cache.ts` (`getOrSetCache`, `invalidateCachePattern`) with automatic serialization and graceful offline fallback, integrated into dashboard and system API routes.
- **Request Deduplication & Abort Signals**: Added `src/lib/api/request-dedup.ts` for in-flight promise sharing and integrated `AbortController` request cancellation on search pages.
- **Search Debouncing**: Created `src/lib/ui/use-debounce.ts` providing `useDebounce` and `useDebouncedCallback` for responsive input filtering without main-thread blocking.
- **Network Call Timeouts**: Created `src/lib/api/fetch-with-timeout.ts` wrapping fetch with `AbortSignal.timeout` to prevent socket starvation and hung connections.
- **Background Job Queue**: Added Redis-backed job queue `src/lib/queue/background-jobs.ts` (`enqueueJob`, `processNextJob`) for non-blocking task offloading.
- **Token Streaming Utility**: Added `src/lib/ai/stream-response.ts` (`streamTextResponse`, `streamSSEResponse`) for token-by-token Web ReadableStream streaming.
- **Optimistic UI Updates**: Implemented optimistic state updates with rollback on failure for notification reading and batch actions.
- **Parallel Independent Requests**: Combined independent sequential fetches in RMA creation and inventory forms into unified `Promise.all` requests.
- **List Virtualization**: Created `src/lib/ui/use-virtual-list.ts` for DOM windowing of large inventory and table datasets.
- **Self-Hosted Font Optimization**: Restricted self-hosted Inter font to required weights (400, 500, 600, 700) with `display: 'swap'`.
- **OpenTelemetry & Web Vitals**: Added `src/instrumentation.ts`, Server-Timing request tracer `src/lib/telemetry/tracer.ts`, and client Core Web Vitals telemetry tracker `src/lib/telemetry/web-vitals.ts`.

## 1.2.24 — 2026-11-16

### Changed

- Implemented comprehensive 17-point design system updates across global styles and UI components:
  - **4px Spacing Grid**: All component padding, gaps, and heights strictly adhere to 4px multiples.
  - **16px Minimum Body Text**: Body copy, form inputs, select options, and dropdown items standardized to `text-base` (`1rem`) with `1.5` line height to prevent iOS zoom and maximize legibility.
  - **44px Tap Targets**: Standardized all buttons, inputs, select triggers, dropdown rows, dialog close buttons, tabs triggers, and sidebar navigation links to `min-h-[44px]`.
  - **Concentric Radii**: Implemented $R_{inner} = \max(0, R_{outer} - P)$ across cards, dropdown menus, select popovers, and navigation tabs.
  - **High Contrast & Bold Typography**: Upgraded labels, table headers, buttons, cards, and status badges to `font-semibold` / `font-bold` with WCAG AA $\ge 4.5:1$ contrast.
  - **Hairline Borders & Soft Shadows**: Replaced heavy grey borders with subtle hairline borders (`border-border/60` / `dark:border-white/10`) and diffused low-opacity shadows (`shadow-soft`).
  - **Dark Mode Elevation**: Replaced harsh color inversions with elevated tonal surface layers (background $\rightarrow$ card $\rightarrow$ popover).
  - **Action-Oriented Empty States**: Updated empty state rows across `/rma`, `/receiving`, `/inspection`, `/disposition`, `/inventory`, `/shipping`, `/accounts`, `/search`, `/notifications`, `/reports`, and dashboard to provide concise single-statement guidance on what to do next without redundant titles or descriptions.
  - **Form Field Error Remediation**: Created `FormField`, `FormLabel`, and inline error helpers with centered alert icons displaying actionable fix guidance adjacent to form fields.
  - **Distinct Interactive States**: Refined hover, focus-visible (`ring-2 ring-primary/20`), active, disabled, and loading states for inputs, selects, buttons, and links.

## 1.2.23 — 2026-11-16

### Added

- In-page document, shipping label, and photo preview system (`DocumentPreviewModal` and `FilePreviewCard`), eliminating all external window openings (`target="_blank"`) across RMA details, shipments, check-in, inspection, and inventory.
- Full-featured warehouse preview modal with zoom controls (50% to 300%), 90° rotation for sideways labels, 1:1 view reset, direct document/label printing with 4×6 thermal and 8.5×11 sheet formatting, and secure local downloading.
- Authenticated inline attachment serving route (`GET /api/storage/attachment/[id]`) with session verification, entity RBAC checks, S3 streaming, ETag HTTP caching (`304 Not Modified`), and persistent URLs that resolve 15-minute token expiration limitations.
- Workstation settings in Settings (`/settings`): added "Labels and photos" configuration for default shipping label print formats (4×6 thermal vs. 8.5×11 standard sheet), default preview sizing, and high-resolution rendering, persisted to workstation local storage.
- Next.js image optimization settings in `next.config.ts` supporting AVIF and WebP modern image formats, device responsive breakpoints, 24-hour cache TTL, inline content disposition, and SVG security sandboxing.

### Changed

- Replaced external link buttons with interactive in-page `FilePreviewCard` and preview dialog triggers across:
  - Return management details (`/rma/[id]`)
  - Shipment packing and dispatch tracking (`/shipping/[id]`)
  - Outbound shipment creation dialog (`/shipping`)
  - Return intake registration form (`/rma/new`)
  - Receiving and inspection photo capture (`PhotoCapture.tsx`)
  - Inventory item catalog table and edit dialog (`/inventory`)
- Updated S3 presigner (`generatePresignedViewUrl`) with `ResponseContentDisposition: "inline"` to guarantee browsers render files inline rather than triggering automatic file downloads.

### Changed

- Streamlined and cleaned local operational demo data down to a single clean return (`RMA-2026-000001` in `ACCEPTED` state), single active eBay account (`Apex Tech Deals`), and single catalog item (`Apple MacBook Pro 14" M3 (512GB Space Gray)`), ready for clean physical check-in and lifecycle walkthroughs.
- Purged dead code and unused prototype components from the repository:
  - Removed `src/components/ui/bar-chart-demo.tsx`
  - Removed `src/components/ui/cue-dot-graph-card.tsx`
  - Removed `src/components/ui/demo.tsx`
- Refactored `src/app/(dashboard)/dashboard/page.tsx` into a clean Next.js server redirect to the canonical overview route (`/`).
- Fortified `AppShell` with fallback `RoleProvider` wrapping so client components consistently receive authorized session context across all top-level and direct URL mounts.
- Added comprehensive end-to-end browser walkthrough suite (`scripts/test-e2e-browser-walkthrough.ts`) validating all 18 application routes, check-in workstation, inspection station allocation, physical inspection and grading, split disposition approval, inventory restock execution, and outbound logistics with zero errors.

## 1.2.21 — 2026-11-16

### Fixed

- Redesigned the disposition review and split-allocation page (`/disposition/[id]`):
  - Fixed action buttons at the bottom: removed dynamic error text (`"Assign the correct number of items first"`) from the button label, replaced full-width desktop buttons with a clean action footer featuring a secondary "Back to next steps" action and properly sized primary action buttons.
  - Added dedicated allocation validation banners with a one-click "Auto-fit to received" button to instantly resolve over-allocated item counts.
  - Added 1-click channel assignment chips for single-quantity returns (`received === 1`), eliminating manual number entry errors.
  - Added decrement/increment stepper buttons (`[-]` / `[+]`) and bound checks for multi-quantity returns.
  - Restructured the "Next-step details" section into organized, channel-specific cards with item count badges, work area selectors, and channel-specific inputs (eBay accounts, repair jobs, disposal reasons, hold reasons).
  - Ensured all active channels (including historical vendor returns) remain visible and adjustable in line item allocations.

## 1.2.20 — 2026-11-16

### Fixed

- Overhauled skeleton shadow loading across the entire application so loading states accurately mirror the geometric structure and visual layout of their target pages instead of displaying generic, mismatched placeholders.
- Added route-specific Next.js `loading.tsx` boundaries for all primary dashboard sections (`/rma`, `/rma/new`, `/rma/[id]`, `/receiving`, `/receiving/[id]`, `/inspection`, `/inspection/[id]`, `/disposition`, `/disposition/[id]`, `/inventory`, `/shipping`, `/shipping/[id]`, `/accounts`, `/reports`, `/notifications`, `/settings`, `/search`), preventing layout mismatch during route transitions.
- Re-architected `src/components/ui/skeleton.tsx` with dedicated, accessible page layout skeletons (`DashboardOverviewSkeleton`, `RmaTableSkeleton`, `RmaNewSkeleton`, `RmaDetailSkeleton`, `ReceivingQueueSkeleton`, `ReceivingWorkstationSkeleton`, `InspectionQueueSkeleton`, `InspectionDetailSkeleton`, `DispositionQueueSkeleton`, `DispositionDetailSkeleton`, `InventoryPageSkeleton`, `ShippingListSkeleton`, `ShippingDetailSkeleton`, `AccountsPageSkeleton`, `ReportsPageSkeleton`, `NotificationsPageSkeleton`, `SettingsPageSkeleton`, `SearchPageSkeleton`).
- Upgraded in-page dynamic loading states across `/inventory`, `/accounts`, `/reports`, `/notifications`, and `/search` to preserve full table structures, headers, and column alignments with `TableSkeletonRows` instead of abrupt content collapse.
- Upgraded dashboard overview panel loading skeletons (`DashboardOverview.tsx`) to match the real widgets: horizontal bar chart skeleton for returns by account, dot matrix grid and breakdown list skeleton for next steps, and concentric radial rings chart skeleton for items to check.
- Fixed TypeScript channel type variance in disposition detail auto-fit calculations (`/disposition/[id]`).

## 1.2.19 — 2026-11-16

### Changed

- Streamlined physical work area management: removed Code and Barcode inputs from the "Edit work area" and "Add work area" modal dialogs in Settings (`/settings`). Physical work areas are now represented and identified strictly by their descriptive names across all warehouse operations.
- Backend location endpoints (`POST /api/locations` and `PATCH /api/locations/[id]`) updated to handle name-first work area records, auto-generating slug-based codes and barcodes to preserve database uniqueness and foreign key integrity without burdening operators with technical codes.
- Modernized dropdown menus across the entire application: eliminated all remaining native `<select>` tags and standard Radix triggers, standardizing on the custom `SearchableSelect` component with typeahead search, unified styling matching input borders, zero blue focus rings, keyboard navigation (Arrow Up/Down, Enter, Esc), and smart viewport-aware popover positioning.
- Converted dropdown menus across:
  - Shipping creation and line item selection (`/shipping`)
  - Shipping package type and carrier dispatch (`/shipping/[id]`)
  - Inventory receive, transfer, move, and listing management (`/inventory`)
  - Disposition channel and target work area routing (`/disposition/[id]`)
  - Inspection bay allocation (`/inspection`)
  - Report definitions and account filters (`/reports`)
  - Settings scanners, page sizes, date ranges, and work area purpose selection (`/settings`)
  - User Management role assignment, status updates, and custom permission overrides (`src/components/settings/UserManagement.tsx`)

## 1.2.18 — 2026-11-16

### Changed

- Completely removed customer address requirements from both frontend and backend shipping workflows:
  - In the "New shipment" modal dialog (`/shipping`), removed physical street, city, state, and postal code fields; streamlined the dialog to Order details (eBay account, eBay order number, order or customer name, package count, shipping notes) and Shipping logistics (carrier, tracking number, shipping label upload).
  - In the shipments table (`/shipping`), replaced destination address displays with concise order and customer details.
  - In the shipment detail page (`/shipping/[id]`), converted the overview card into "Order details", displaying order name, eBay order number, eBay account, and shipping notes without physical address lines.
  - In the backend shipping engine (`src/lib/shipping/engine.ts`) and API schema (`src/app/api/shipping/route.ts`), removed mandatory address validations, safely defaulting database records to empty payloads while retaining order ID, customer name, tracking, and label associations.

### Fixed

- Comprehensive elimination of lingering blue focus rings, tap highlight borders, and element focus outlines across all project components (inputs, selects, textareas, active sidebar items, filters, and cards).
- Cleaned up active sidebar navigation indicators, removing thick blue left border strips and ring overlays.
- Replaced bulky status badge tiles with minimalist inline status indicators with discrete colored dots.
- Replaced legacy text queues with the clean radial rings chart component for "Items to check" on the dashboard overview.
- Added missing form state bindings in `/shipping` creation modal for full TypeScript compliance.

## 1.2.17 — 2026-11-16

### Added

- Expanded "New shipment" dialog to a full-width responsive modal (`sm:max-w-4xl lg:max-w-5xl`) with a clean two-column layout for order/customer information and shipping logistics.
- Integrated carrier tracking number input and pre-signed shipping label attachment upload directly into the shipment creation flow.
- Added live carrier tracking lookup links (USPS, UPS, FedEx, DHL) and one-click tracking copy to shipment details (`/shipping/[id]`).
- Added shipping label download/viewing directly from the shipment detail card and dispatch summary.
- Integrated available inventory balances in local development seeding (`scripts/seed-local-demo.mjs`) for live end-to-end shipment reservation, dispatch deduction, and return restock workflows.

### Fixed

- Resolved narrow, cramped pop-up layout on `/shipping` where fields and item selectors were previously compressed into a single narrow column.
- Updated `/api/storage/presign` and `/api/shipping` endpoints to support uploading and linking carrier shipping labels during shipment order creation.

## 1.2.16 — 2026-11-16

### Changed

- Simplified work area configuration in Settings: removed the code and barcode input fields from both "Edit work area" and "Add work area" modal dialogs.
- Cleaned up the physical work area overview table: removed the subordinate code and barcode labels underneath workflow use badges.
- Updated work area representation across the application so areas are identified directly by their descriptive names across check-in (`/receiving/[id]`), item checks (`/inspection`), next steps (`/disposition/[id]`), and stock intake/transfers (`/inventory`).
- Updated `POST /api/locations` and `PATCH /api/locations/[id]` endpoints to allow creating and updating work areas with name and purpose only, auto-generating unique codes and barcodes in the database to preserve data integrity and backward compatibility.

## 1.2.15 — 2026-11-16

### Fixed

- Eliminated click focus highlight outlines globally across all SVG graphics, charts, table viewports, tabs, and dashboard cards.
- Removed `tabIndex={0}` and added `outline-none focus:outline-none select-none` to `RadialRingsChart` SVG elements and arcs, preventing browser focus bounding boxes from appearing when clicking on "Items to check".
- Cleaned up focus ring classes from `Table` viewports, KPI card links, `NextStepsDotGraph`, `BarChart`, `TabsTrigger`, and navigation buttons.

## 1.2.14 — 2026-11-16

### Fixed

- Completely removed the double blue focus ring (`focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`) and blue highlight across all inputs, textareas, selects, and controls in both light and dark modes.
- Replaced `--ring` variable definition in `globals.css` with neutral subtle tones instead of `--primary` (blue), preventing any child element from inheriting a blue focus glow.
- Standardized focus state on `Input`, `SearchableSelect`, and `Select` components to a clean, single neutral border (`border-input`) with zero offset and zero box-shadow.

## 1.2.13 — 2026-11-16

### Fixed

- Eliminated duplicate error alert banners across RMA check-in (`/receiving/[id]`), item check (`/inspection/[id]`), and next steps (`/disposition/[id]`) that previously rendered redundant alerts at both the top and bottom of the pages simultaneously.
- Standardized workflow feedback through Sonner toast notifications (`AppToaster`), ensuring single, non-duplicative, properly aligned notices at the top-right corner with zero page content displacement or visual jitter.
- Initialized check-in package count to `1` by default and added field-level validation extraction on `/api/receiving` submissions to prevent generic "Check the form and try again" errors.

### Fixed

- Replaced chunky bordered "CSS tile" status pills across table rows and views with clean, modern inline dot indicators (`size-1.5 rounded-full`) and crisp typography.
- Standardized `RmaStatusBadge` across `/rma`, `/inspection`, `/receiving`, `/rma/[id]`, and dashboard overviews to use minimalist dot-accented statuses without borders or background tint boxes.
- Cleaned up status badges in `src/components/ui/badge.tsx` and custom pills in shipping, disposition, receiving, accounts, and user management.

## 1.2.11 — 2026-11-16

### Added

- Added universal custom `SearchableSelect` component (`src/components/ui/searchable-select.tsx` and `components/ui/searchable-select.tsx`) supporting live typeahead filtering, keyboard navigation (Arrow Up/Down, Enter, Esc), custom popovers, checkmark indicators, sub-labels (SKUs/account codes), and standard HTML5 form validation.
- Populated sample catalog items and listings in the local development database seed (`scripts/seed-local-demo.mjs`) enabling live product searching and auto-fill in intake forms.

### Fixed

- Replaced native OS `<select>` elements with `SearchableSelect` across `/rma/new` (eBay Account, Carrier, Catalog Item), `/rma` (Status filter), `/rma/[id]` (Carrier, Priority), `/inspection/[id]` (Condition, Functionality), and `/receiving/[id]` (Work Area).
- Completely eliminated OS-level blue selection highlight bars and browser default blue focus outlines by enforcing zero-ring reset and input-matched borders in `globals.css` and `select.tsx`.

## 1.2.10 — 2026-11-16

### Fixed

- Fixed vertical row misalignment and layout jumps in the receiving line check table (`/receiving/[id]`) by establishing consistent vertical centering (`align-middle`) on all primary table cells.
- Re-architected item count discrepancy notes: when extra or missing items are recorded, a dedicated full-width sub-row seamlessly appears beneath the line item, eliminating cramped 2-line table cells, vertical cell drift, and horizontal column distortions.
- Balanced receiving table column widths and matched header alignments across `#`, `Still expected`, `Checked in`, and `Difference` columns, removing the disproportionate void in the item name column.
- Added leading-zero sanitization and auto-select on focus (`onFocus={(e) => e.target.select()}`) to the checked-in quantity field, preventing inputs like `01`.
- Added contextual error banners adjacent to the submit actions across intake and detail workflows (`/receiving/[id]`, `/inspection/[id]`, `/disposition/[id]`) preventing jarring whole-page layout shifts when validation fails.
- Removed AI placeholder helper copy beneath the "Check the items" card header in strict accordance with project UI rules.

## 1.2.9 — 2026-11-16

### Added

- Integrated the interactive, accessible `BarChart` component into the Returns by eBay account card on the operations overview dashboard, supporting horizontal bar orientation, entrance motion, and gliding tooltips.
- Added an interactive concentric radial rings chart (`ItemsToCheckRings` / `RadialRingsChart`) adapted from 21st.dev to the Items to check card on the operations overview dashboard, providing visual queue density across eBay accounts with clean empty-state tracking.
- Added an animated dot-matrix histogram (`NextStepsDotGraph`) to the Next steps for items card on the operations overview dashboard, providing interactive channel popovers and responsive dot distributions matching warehouse disposition states.
- Harmonized card grid vertical alignment across operations overview dashboard panels (`items-stretch` flex column layout).
- Integrated the `cue-dot-graph-card` foundation component in `src/components/ui/` with full TypeScript strictness support.
- Added demo seed script (`scripts/seed-local-demo.mjs`) for local development testing.


### Fixed

- Added horizontal overflow prevention (`max-width: 100%`, `overflow-x: clip`) on the root document elements in `src/app/globals.css` to prevent sideways scrolling and viewport shifting.
- Modernized top navigation header into a flex layout with fixed non-shrinking branding and controls, preventing brand header truncation ("eBay Management" being crushed or clipped).
- Expanded Create Return (`/rma/new`) container width to `max-w-[1400px]` matching all intake and detail screens.
- Re-architected the return line item card grid in `/rma/new` to a balanced 2-row layout (Row 1: item selector and title; Row 2: eBay item number, number expected, unit price) eliminating cramped fields, wrapped labels, and orphaned single inputs.
- Balanced operations overview dashboard panel grid to `lg:grid-cols-3` with full-width spanning for the third card on tablet viewports (`md:col-span-2 lg:col-span-1`).
- Removed the thick blue left border indicator and bold weight styling from active sidebar navigation links for a cleaner, consistent visual hierarchy.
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
