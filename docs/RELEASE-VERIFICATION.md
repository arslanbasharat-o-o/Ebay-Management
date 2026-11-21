# v1.8.0 verification — 2026-11-21

## Scope

Reviewed the return intake, physical receiving, next-step proposal, inventory ledger, outbound shipping, attachment authorization, tracking integration, settings, authentication/session, and deployment paths. This release fixes reproduced defects and adds focused regression coverage; it is not a certification that all possible bugs have been eliminated.

## Checks

| Check | Result |
| --- | --- |
| TypeScript, including unused local declarations | Passed |
| ESLint | No warnings or errors |
| Production Next.js build | Passed |
| Unit, integration and adversarial tests | 737 passed in 74 files |
| Browser tests in installed Google Chrome | 41 passed |
| Responsive page checks | 14 routes at 1440px and 390px; no page errors or page-wide overflow |
| Receive-and-finish handoff | Browser confirmed direct navigation to next steps; database confirmed review status |
| Drizzle migration metadata | Passed |
| Additive tracking queue index migration on isolated database | Passed |
| Production dependency audit | No known advisories reported |
| Existing production 17TRACK credential | Authenticated successfully using the official quota endpoint; quota available |

Tests used the isolated test database and Redis namespace. Test users, items and API response fixtures were not added to production. Production was read before deployment: returns, products, balances, shipments and attachments were all empty, and the checked quantity invariants had no violations.

## Main corrections

- One official tracking provider, encrypted and verified Settings credentials, explicit provider errors, accurate status/date parsing, persisted distinct scans, and a shared polling lock.
- Supplier delivery does not create warehouse receiving. Physical receipt and stock movement still require an authorized operator.
- Receipt and check-in completion commit together. Successful check-in goes directly to next steps for authorized viewers.
- Ordinary return edits cannot bypass lifecycle operations, move records into unassigned accounts, or change received stock identity or quantities.
- Private labels require record-level access even when an account-assignment list is empty. Warehouse writes require assigned work areas.
- Hard deletion cannot erase received/processed returns or inventory with stock movement history.
- Print templates escape record text and use sandboxed frames. Duplicate print triggers, incorrect shipment quantities/order fields, and invented print defaults were removed.
- Retired scraper source, service deployment, fallback integrations, and unused status-edit controls were removed. Production images exclude demo-seeding and data-erasure utilities. Fonts are bundled locally.

## Limits

Production contains no packages to test against. The existing 17TRACK credential was verified live, while registration, scans, delivery transitions and error handling were verified against documented provider response fixtures and the isolated database. No live package record was fabricated to test those paths. Physical printer output was not tested.

The previous application image is retained for rollback. The migration adds an index and is compatible with the previous application.
