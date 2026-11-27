# v1.11.4 verification — deployed 2026-11-28 PKT

Source commit: `ff19054ed4fa4d222919451be242fb9379e0bbdf`. Production: [ebay.txparts.io](https://ebay.txparts.io). Image: `ebay-management-app:1.11.4`.

| Check | Result |
| --- | --- |
| Recursive baseline inventory | 441 tracked files; 437 text files; 22 domain directories |
| Identified findings | 18 addressed: 7 P1, 8 P2, 3 P3; includes verification and infrastructure defects |
| Unit/integration/adversarial suite | 799 passed in 81 files; 20 added cases |
| Browser suite | 42 passed; one added incoming-stock workflow |
| TypeScript / ESLint / production build | Passed |
| Dependency advisory lookup | No advisories returned for 985 installed dependency versions |
| Migration journal / candidate migrations | 30 SQL files present; candidate database up to date; no new migration |
| Database backup restore | Passed in separate database |
| Candidate and live API smoke | Each: 23 HTTP 200 reads and four expected HTTP 401 denials; invalid filters returned HTTP 400 |
| Live responsive browser checks | 17 routes × desktop/phone = 34 passed; no page/API server errors or document overflow |
| Live Settings | v1.11.4 · Live; saved 17TRACK integration configured with quota available |
| Production data | Counts unchanged; zero negative balances; zero ledger reconciliation differences |
| Containers | Web, PostgreSQL, Redis and RustFS healthy |

The private candidate used its own restored database and Redis. Live checks used temporary diagnostic sessions for an existing administrator; the sessions were removed. Production warehouse records and integration credentials were preserved. Existing over-receipt data was unchanged. Physical printing, real-package carrier events and real WebAuthn hardware were not tested. No benchmarked performance gain or absence of all possible bugs is claimed.

Full issue tracker, modified-file list, scope limits, backup references, image ID and executable rollback instructions: [Audit report](AUDIT-2026-11-27.md).

---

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

## Production deployment

Deployed to [ebay.txparts.io](https://ebay.txparts.io) on 2026-11-21 from application commit `93d22b86d5efcec85d13fdf98f9e9306ad4f9184`, using `ebay-management-app:1.8.0`.

- The candidate passed private health and version checks before the web container was switched.
- Public health and version endpoints passed after deployment. Settings visibly displayed **v1.8.0 · Live**, with **17TRACK configured**.
- The existing encrypted 17TRACK key authenticated successfully after deployment, with quota available. No credential was exposed or replaced.
- PostgreSQL, Redis, object storage and the web container were healthy. Operational record counts and checked quantity invariants matched the pre-deployment results.
- The obsolete scraper tracker container was removed. The temporary candidate container and its private listener were removed.
- The v1.7.15 web image and stopped container remain available for rollback. A protected database snapshot was saved before applying the additive migration.

## Limits

Production contains no packages to test against. The existing 17TRACK credential was verified live, while registration, scans, delivery transitions and error handling were verified against documented provider response fixtures and the isolated database. No live package record was fabricated to test those paths. Physical printer output was not tested.

The previous application image is retained for rollback. The migration adds an index and is compatible with the previous application.
