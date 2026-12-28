# eBay Management

[![CI](https://github.com/arslanbasharat-o-o/Ebay-Management/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/arslanbasharat-o-o/Ebay-Management/actions/workflows/ci.yml)
[![CodeQL](https://github.com/arslanbasharat-o-o/Ebay-Management/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/arslanbasharat-o-o/Ebay-Management/actions/workflows/codeql.yml)

Returns and warehouse operations for multi-account eBay sellers.

**Live application:** [ebay.txparts.io](https://ebay.txparts.io/)

## What it does

- Tracks eBay returns from intake and parcel arrival through inspection and final decisions.
- Records received items, serial numbers, condition, photos, and quantity differences.
- Manages inventory, locations, suppliers, relisting, repairs, holds, and disposal approvals.
- Supports outbound picking, packing, shipping, and operational reports.
- Applies role and account access controls and keeps an audit trail of key actions.

## Technology

| Area | Stack |
| --- | --- |
| Web application | Next.js 15, React 19, TypeScript |
| Data | PostgreSQL 18, Drizzle ORM, Redis 7 |
| Authentication | Better Auth, Argon2, TOTP |
| File storage | S3-compatible storage, including RustFS and AWS S3 |
| UI | Tailwind CSS 4 |
| Quality checks | Vitest, Playwright, ESLint, TypeScript, CodeQL |
| Delivery | Docker Compose, GitHub Actions, KVM4 |

## Run locally

You need Node.js 22 or later, pnpm 12.18 or later, PostgreSQL 16 or later, Redis 7 or later, and an S3-compatible object store.

```bash
git clone https://github.com/arslanbasharat-o-o/Ebay-Management.git
cd Ebay-Management
pnpm install
cp .env.example .env
```

Set the local database, Redis, authentication, and object-storage values in `.env`. The [environment reference](docs/ENVIRONMENT.md) explains each setting. Then initialize the local database and start the app:

```bash
pnpm db:migrate
pnpm db:bootstrap-admin
pnpm dev
```

Label search also requires Poppler (`pdfinfo`, `pdftotext`, `pdftoppm`), Tesseract with English language data, and ZBar (`zbarimg`) on the server's PATH. The Docker image includes them. On macOS, install them with `brew install poppler tesseract zbar`. On Debian or Ubuntu, install `poppler-utils tesseract-ocr tesseract-ocr-eng zbar-tools`.

Open [http://localhost:3000](http://localhost:3000). Demo-data commands are available for local development; never run them against production data.

Useful checks:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```

## GitHub checks and production delivery

The maintained branch is `main`. Push reviewed changes to GitHub to start CI and CodeQL. CI checks types, lint, tests, the production build, and the Docker image. The production workflow waits for both CI and CodeQL to pass on the exact commit before deployment.

After the checks pass, GitHub Actions creates and restore-verifies one encrypted PostgreSQL-and-RustFS backup set, removes older eBay Management backup sets, then deploys the verified image to KVM4. It checks application health and version and removes superseded application releases and images. Database, Redis, and object-storage volumes are preserved; the single verified backup remains on the server.

Documentation-only changes do not trigger a production deployment. For each application release, update the version in `package.json`, add a dated section to `docs/CHANGELOG.md`, and keep the Docker image version aligned. The workflow validates these values.

## Documentation

- [Staff user guide](docs/USER-GUIDE.md)
- [Developer setup and scripts](docs/DEVELOPMENT.md)
- [Deployment, backup, and restore](docs/DEPLOYMENT.md)
- [Environment variables](docs/ENVIRONMENT.md)
- [Architecture](docs/ARCHITECTURE.md)
- [API reference](docs/API.md)
- [Database and migrations](docs/DATABASE.md)
- [Release history](docs/CHANGELOG.md)
- [Security policy](SECURITY.md)
