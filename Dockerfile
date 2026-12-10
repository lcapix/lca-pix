# syntax=docker/dockerfile:1
# The LCAPIX app as a container: Next.js's standalone server (doc 15 R6.13; run by deploy/compose.yaml, any host).
#
#   docker build -t lcapix-app --build-arg NEXT_PUBLIC_APP_URL=https://<domain> .
#   docker run --env-file deploy/production.env -p 127.0.0.1:3000:3000 lcapix-app
#
# Settings are read at run time (deploy/production.env.example lists them), except NEXT_PUBLIC_*, which are built
# into the browser code and so are build arguments too. Check them inside the image:
#   docker run --rm --env-file deploy/production.env lcapix-app node scripts/ops/env-check.mjs

FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat
RUN corepack enable

# ---- deps: install with the committed lockfile ----
FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod=false

# ---- builder: produce .next/standalone ----
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV BUILD_STANDALONE=1
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID
ENV NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL}
ENV NEXT_PUBLIC_GOOGLE_CLIENT_ID=${NEXT_PUBLIC_GOOGLE_CLIENT_ID}
RUN pnpm run build

# ---- runner: minimal runtime image ----
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# The commit /api/health shows (no VERCEL_GIT_COMMIT_SHA off Vercel).
ARG LCAPIX_COMMIT=
ENV LCAPIX_COMMIT=${LCAPIX_COMMIT}
RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001
# Standalone output already includes the traced node_modules (incl. pdfkit data).
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# The settings check, runnable inside the image (it imports nothing but Node's own modules).
COPY --from=builder /app/scripts/ops/env-check.mjs ./scripts/ops/env-check.mjs
USER nextjs
EXPOSE 3000
# Liveness only: ?live=1 answers without touching the database, so a check every 30 s never keeps Neon awake.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:3000/api/health?live=1"]
CMD ["node", "server.js"]
