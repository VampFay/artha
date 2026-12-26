# ============================================
# Artha AI — Bun-optimized Multi-stage Dockerfile
# ============================================

# Stage 1: Builder — install deps + build
FROM oven/bun:1.4-slim AS builder
WORKDIR /app

# Install build-time deps
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Cache: install deps first
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile

# Copy source (use .dockerignore to skip node_modules, .next, etc.)
COPY . .

# Non-sensitive build environment variables
ENV DATABASE_URL="postgresql://artha:artha@localhost:5432/artha_test"
ENV DIRECT_URL="postgresql://artha:artha@localhost:5432/artha_test"
ENV NEXT_TELEMETRY_DISABLED=1

# Generate Prisma client
RUN bun run db:generate

# Build Next.js (standalone output) with ephemeral build-only JWT placeholder
RUN JWT_SECRET="build-secret-32-chars-long-minimum-padding123" bun run build

# Stage 2: Runner — minimal Bun image
FROM oven/bun:1.4-slim AS runner
WORKDIR /app

# Install tini for proper signal handling (PID 1) + wget for healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends \
    tini wget openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Create non-root user
RUN groupadd -g 1001 -r nodejs && useradd -r -u 1001 -g nodejs artha

# Copy standalone build (Next.js traces deps into .next/standalone)
COPY --from=builder --chown=artha:nodejs /app/.next/standalone ./
COPY --from=builder --chown=artha:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=artha:nodejs /app/public ./public

# Prisma client + schema
COPY --from=builder --chown=artha:nodejs /app/prisma ./prisma
COPY --from=builder --chown=artha:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=artha:nodejs /app/node_modules/@prisma ./node_modules/@prisma

# Worker entrypoint (separate container, same image)
COPY --from=builder --chown=artha:nodejs /app/scripts/start-worker.js ./scripts/

# Create uploads directory (for local-storage mode fallback)
RUN mkdir -p uploads && chown -R artha:nodejs uploads

USER artha

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV NEXT_TELEMETRY_DISABLED=1

# Healthcheck — Next.js server on :3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/api/health || exit 1

EXPOSE 3000

# Use tini as PID 1 for graceful shutdown (handles SIGTERM from Docker)
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["bun", "server.js"]
