# Developer Guide: eBay RMA & Warehouse System

Prerequisites, local setup, coding standards, testing, and development workflows.

---

## 1. System Prerequisites

Ensure the following runtimes and services are available on your development host:

- **Node.js**: `v22.0.0` or higher (verified with Node `v24.x`)
- **Package Manager**: `pnpm` `v12.18.0` (matches the container build)
- **PostgreSQL**: `v16` or higher (`v18` recommended)
- **Redis**: `v7.0` or higher
- **S3 Object Store**: RustFS (local/self-hosted) or AWS S3

---

## 2. Local Environment Setup

### 2.1 Clone and Install Dependencies
```bash
# Clone the repository
git clone <repository-url>
cd "Ebay RMA system"

# Install dependencies using pnpm
pnpm install
```

### 2.2 Configure Environment Files
Copy the environment template:
```bash
cp .env.example .env
```

Populate the required values in `.env` using credentials from your local services. Generate a unique `BETTER_AUTH_SECRET` for each environment and keep populated environment files out of version control. `.env.example` lists the variables used by the application and Docker stack.

For test execution, configure a dedicated database and Redis index in `.env.test`. Never point test variables at a database containing operational data.

### 2.3 Run Database Migrations & Seeding
```bash
# Apply database schema migrations
pnpm db:migrate

# Bootstrap the initial Admin user
pnpm db:bootstrap-admin
```

### 2.4 Start Local Development Server
```bash
pnpm dev
```
The application will be accessible at [http://localhost:3000](http://localhost:3000).

---

## 3. Available Scripts

| Command | Purpose |
| :--- | :--- |
| `pnpm dev` | Starts Next.js development server with hot reload |
| `pnpm build` | Cleans `.next` and compiles an optimized production build |
| `pnpm start` | Runs the compiled Next.js production server |
| `pnpm lint` | Runs Next.js ESLint checks |
| `pnpm typecheck` | Runs `tsc --noEmit` to verify TypeScript types |
| `pnpm test` | Runs all unit, integration, and adversarial tests via Vitest |
| `pnpm test:watch` | Runs Vitest in watch mode |
| `pnpm test:coverage` | Generates test coverage report via `@vitest/coverage-v8` |
| `pnpm test:e2e` | Runs Playwright end-to-end browser test suites |
| `pnpm db:generate` | Generates SQL migrations using Drizzle Kit |
| `pnpm db:migrate` | Applies pending SQL migrations to the database |
| `pnpm db:push` | Pushes schema directly to the database (dev only) |
| `pnpm db:studio` | Opens Drizzle Studio web GUI for inspecting tables |
| `pnpm db:bootstrap-admin` | Creates the initial Admin account when the users table is empty |
| `pnpm db:verify-sequences` | Stress tests concurrent gapless RMA sequence generation |

---

## 4. Testing & Verification Workflows

### GitHub change flow

1. Create a branch from `main` for each change: `git switch -c feature/short-description`.
2. Push the branch to GitHub. The pull request checks run after you open a PR into `main`: typecheck, lint, unit and integration tests, adversarial tests, Playwright browser tests, a production build, and a Docker build. CodeQL scans the source and dependency review checks changed packages.
3. GitHub blocks merging until the required CI and security checks pass.
4. Production is not updated when a pull request is merged. Start **Deploy to KVM4** from GitHub Actions and select `main` only when you are ready to release. The workflow verifies that CI passed for that exact commit before it connects to the server.

The main branch CI run saves its exact production Docker image and SHA-256 checksum as a GitHub Actions artifact. The deploy workflow verifies the artifact, confirms both CI and CodeQL passed for that commit, and loads that image on KVM4; the server does not rebuild a different image from the same source. Artifacts are retained for 30 days.

Third-party GitHub Actions are pinned to full commit hashes. Dependabot checks action, Docker, and pnpm dependencies weekly so the pins and runtime images stay updateable.

For an application release, update `package.json`, add the dated version heading to `docs/CHANGELOG.md`, and match the image tag in `docker/docker-compose.kvm4.yml`. CI and the production workflow both check these values.

The test suite spans unit, integration, adversarial stress, and browser-based role and workflow checks. GitHub runs all four suites on pull requests:

```bash
# 1. Typecheck the entire codebase
pnpm typecheck

# 2. Run the complete Vitest test suite
pnpm test

# 3. Run targeted test suites
pnpm vitest run tests/unit/
pnpm vitest run tests/integration/
pnpm vitest run tests/adversarial/

# 4. Verify RMA sequence generator under transaction rollback
pnpm db:verify-sequences
```

Tests that write to PostgreSQL or Redis use `.env.test`. Its database name must include `test`, and it must use a different database and Redis index from `.env`. Integration and adversarial tests create and remove records; never point test variables at an application or production database.

### Test Suite Structure
- `tests/unit/`: Pure algorithmic and isolated component tests (state machines, redactor, scoping, ledger).
- `tests/integration/`: Multi-table database workflows (intake, receiving, inspection, disposition, shipping, reporting).
- `tests/adversarial/`: Concurrency race conditions, separation of duties bypass attempts, and quantity conservation stress harnesses.
- `tests/e2e/`: End-to-end browser workflows using Playwright.

---

## 5. Coding & UI Standards

### 5.1 Strict UI Guidelines (Zero AI Boilerplate Copy)
Interface copy stays short and operational. These rules apply to everyone:

1. **No Subtitles Under Page Headings**:
   - Do NOT add AI-generated subtitles or summary captions under `<h1>` or `<h2>` elements.
   - Forbidden: `Real-time returns, receiving, inspection...`, `Returns and warehouse operations`.
   - Correct: Clean, direct headers such as `<h1>Operations overview</h1>` or `<h1>Returns</h1>`.

2. **No Filler Text on Metric / KPI Cards**:
   - Do NOT add explanatory caption strings under numbers.
   - Forbidden: `Across all eBay accounts`, `Awaiting physical inspection`, `Requires supervisor sign-off`.
   - Correct: Display only the metric title and the formatted tabular count.

3. **No Duplicate Messaging in Empty States**:
   - Use a single, concise statement for empty states.
   - Correct: `<p>No eBay accounts added.</p>` or `<p>No items found.</p>`.
   - Never stack redundant titles and descriptions.

4. **Professional Warehouse Tone**:
   - Keep interface copy concise, functional, and uncluttered.
   - Display actionable operational data only.

### 5.2 TypeScript and architecture
- **Explicit Types**: Avoid `any`; use strictly typed interfaces and PostgreSQL enums defined in `src/lib/db/schema.ts`.
- **State Machine Isolation**: Define domain states and transition maps in `src/lib/<domain>/states.ts` rather than mixing them with execution logic.
- **Transactional Atomicity**: All multi-table balance or state modifications must execute inside `db.transaction(async (tx) => { ... })`.
- **Row-Level Locking**: Acquire row locks with `.for("update")` when checking quantities or advancing statuses to prevent race conditions.
- **Deadlock Avoidance**: When locking multiple items or balances, always sort identifiers lexicographically before acquiring locks.

---

## 6. Agent Tooling

Project-local OpenCode configuration lives in this repository:

- `opencode.json` enables the `@dietrichgebert/ponytail` plugin.
- `.opencode/skills/` holds project skills such as `gsd-ui-phase` and `gsd-ui-review`.
- `.opencode/commands/` holds project slash commands.
- `.opencode/plugins/` holds local plugins.

Run `pnpm install` to refresh tooling dependencies. OpenCode reloads agents, commands, skills, and plugins automatically after configuration changes.
