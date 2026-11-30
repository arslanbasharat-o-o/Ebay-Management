# Application Architecture

## Runtime

The application uses Next.js 15, React 19, TypeScript, PostgreSQL through Drizzle ORM, Redis, and S3-compatible object storage. The Docker stack is defined in `docker/docker-compose.yml`; application configuration is supplied through environment variables.

## Source Layout

| Path | Responsibility |
| --- | --- |
| `src/app/` | Next.js pages, layouts, and API route handlers |
| `src/components/` | Reusable interface components and application layouts |
| `src/lib/<domain>/` | Domain operations and state contracts |
| `src/lib/db/` | Drizzle schema, relations, and database connection |
| `scripts/` | Database migration and administrator provisioning scripts |
| `drizzle/` | PostgreSQL migration SQL and snapshots |
| `tests/` | Unit, integration, adversarial, and browser tests |
| `docs/` | Architecture, operations, environment, API, and user documentation |
| `.opencode/` | Project skills, commands, and plugins for OpenCode agents |

## State Contracts

State names and legal transitions are defined in domain modules and checked by the corresponding write paths:

| Workflow | Contract | Enforcement |
| --- | --- | --- |
| RMA lifecycle | `src/lib/rma/states.ts` | `src/lib/rma/lifecycle.ts` validates transitions, authorization, and writes status history. |
| Physical receiving | `src/lib/receiving/states.ts` | Receiving operations validate eligible RMA states. Closure is recorded in RMA status history and blocks later receipts. |
| Inspection | `src/lib/inspection/states.ts` | A line is complete only when it has an inspection session with `completedAt`. |
| Disposition decision | `src/lib/disposition/states.ts` | Final eBay decisions move to an approved terminal state; legacy pending proposals may still be approved or rejected. |
| Inventory | `src/lib/inventory/states.ts` | Movement type, source/destination states, and reference type are validated by the inventory ledger. Serialized-unit transitions are derived from the movement contract. |
| Outbound shipping | `src/lib/shipping/states.ts` | Shipment transitions and permitted actions are checked by the shipping engine. |

Disposition decisions require receiving closure and completed inspections for every received RMA line. eBay staff finalize decisions and inventory quantity changes, RMA status changes, and audit history are committed transactionally. Complete decisions close the return automatically.

## Database

`src/lib/db/schema.ts` is the schema source of truth. It defines the PostgreSQL enums, tables, foreign keys, indexes, and check constraints. Apply committed migrations with `pnpm db:migrate`; generate new migrations with `pnpm db:generate` and review the resulting SQL before deployment.

## Configuration

`.env.example` lists application, Docker, backup, and test variables. Keep credentials in the deployment environment or a secret manager; do not commit populated environment files.
