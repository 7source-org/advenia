# Production images (Next.js standalone).
#   docker build -t advenia .                                → application image (default)
#   docker build --target migrate -t advenia:migrate .       → runs `prisma migrate deploy` (Job/initContainer)
#
# One image serves any Instance: every variable, NEXT_PUBLIC_* and secrets included, is read when the container starts.

FROM node:24-alpine AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# ── Dependencies (includes devDependencies: the build and the prisma CLI need them) ──
FROM base AS deps
COPY package.json package-lock.json .npmrc prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci

# ── Build ────────────────────────────────────────────────────────────────────
FROM base AS builder
# These values exist only in this stage: the final image has none of them
ENV SKIP_ENV_VALIDATION=1 \
    BETTER_AUTH_SECRET=build-only-placeholder-never-used-at-runtime
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ── Size of each route's first JavaScript (CI only: `docker build --target sizes .`) ──
FROM builder AS sizes
RUN npm run check:sizes

# ── Database migrations ──────────────────────────────────────────────────────
# Only the Prisma CLI, at the versions of package-lock.json: the whole node_modules would make a 2 GB image
FROM base AS migrate-deps
COPY package.json package-lock.json .npmrc ./
COPY scripts/prisma-only-package.mjs ./scripts/
RUN node scripts/prisma-only-package.mjs && npm install --no-audit --no-fund && rm -r scripts

FROM base AS migrate
COPY --from=migrate-deps /app/node_modules ./node_modules
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
USER node
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

# ── Runtime ──────────────────────────────────────────────────────────────────
FROM base AS runner
ENV NODE_ENV=production \
    NEXT_MANUAL_SIG_HANDLE=true \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN addgroup -S -g 1001 nodejs && adduser -S -u 1001 -G nodejs nextjs
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
