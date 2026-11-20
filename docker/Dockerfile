# Stage 1: Base Alpine runtime with Node 22
FROM node:22-alpine AS base
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl
RUN npm install -g pnpm@12.18.0

# Stage 2: Install dependencies
FROM base AS dependencies
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# Stage 3: Build application with standalone output
FROM base AS builder
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN mkdir -p /app/runtime-packages/drizzle-orm \
    && cp -R "$(readlink -f /app/node_modules/drizzle-orm)/." /app/runtime-packages/drizzle-orm/
RUN mkdir -p /app/public
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
ARG NEXT_PUBLIC_APP_URL=https://ebay.txparts.io
ENV NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL:-https://ebay.txparts.io}
# These build-only placeholders let Next.js evaluate server modules without
# requiring production credentials. The runtime stage receives its own values.
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build \
    REDIS_URL=redis://127.0.0.1:6379 \
    BETTER_AUTH_URL=http://localhost:3000 \
    BETTER_AUTH_SECRET=build-only-secret-not-used-at-runtime \
    S3_ENDPOINT=http://localhost:9000 \
    S3_ACCESS_KEY=build \
    S3_SECRET_KEY=build \
    S3_BUCKET=build \
    S3_REGION=us-east-1
RUN pnpm build

# Stage 4: Production runner with unprivileged user
FROM node:22-alpine AS runner
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy static assets and standalone build output
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
# The standalone tracer omits packages used only by operational scripts.
COPY --from=builder --chown=nextjs:nodejs /app/runtime-packages/drizzle-orm ./node_modules/drizzle-orm/
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/bootstrap-admin.mjs ./scripts/bootstrap-admin.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/seed-local-demo.mjs ./scripts/seed-local-demo.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/clean-operational-data.mjs ./scripts/clean-operational-data.mjs

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]
