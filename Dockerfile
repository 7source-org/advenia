# Production image (Next.js standalone).
#   docker build -t app .                        → application image (default)
#   docker build --target migrate -t app-migrate .  → runs `prisma migrate deploy` (Job/initContainer)
#
# NEXT_PUBLIC_* variables are embedded in the browser JavaScript at build time:
#   docker build --build-arg NEXT_PUBLIC_APP_URL=https://app.example.com --build-arg NEXT_PUBLIC_APP_NAME=App .
# All the others (secrets included) are read at runtime — they never go into the image.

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
ARG NEXT_PUBLIC_APP_URL=http://localhost:3000
ARG NEXT_PUBLIC_APP_NAME=App
# SKIP_ENV_VALIDATION and the placeholder secret exist only in this stage (not in the final image)
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_APP_NAME=$NEXT_PUBLIC_APP_NAME \
    SKIP_ENV_VALIDATION=1 \
    BETTER_AUTH_SECRET=build-only-placeholder-never-used-at-runtime
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ── Size of each route's first JavaScript (CI only: `docker build --target sizes .`) ──
FROM builder AS sizes
RUN npm run check:sizes

# ── Database migrations ──────────────────────────────────────────────────────
FROM base AS migrate
COPY --from=deps /app/node_modules ./node_modules
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
CMD ["npx", "prisma", "migrate", "deploy"]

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
