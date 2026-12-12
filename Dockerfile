# RHESTRA — single-container fullstack image (Next.js app in rhestra/).
# Target: Render (runtime: docker). Locally: docker build -t rhestra . &&
# docker run -p 10000:10000 -v rhestra-data:/data rhestra
# Persistent state (JSON store + accounts) lives in RHESTRA_DATA_DIR (/data);
# mount a volume/disk there or state resets on every container recreate.

FROM node:22-alpine AS deps
WORKDIR /app
COPY rhestra/package.json rhestra/package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY rhestra ./
# NEXT_PUBLIC_* is inlined at build time. If Render doesn't pass it as a
# build arg, set it via `docker build --build-arg NEXT_PUBLIC_SITE_URL=...`
# (or accept the localhost canonical default — cosmetic only, app boots).
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3000
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL}
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=10000 \
    RHESTRA_DATA_DIR=/data
RUN addgroup -S rhestra && adduser -S rhestra -G rhestra \
    && mkdir -p /data && chown rhestra:rhestra /data
COPY --from=builder --chown=rhestra:rhestra /app/node_modules ./node_modules
COPY --from=builder --chown=rhestra:rhestra /app/.next ./.next
COPY --from=builder --chown=rhestra:rhestra /app/public ./public
COPY --from=builder --chown=rhestra:rhestra /app/package.json ./package.json
# No USER directive: Render persistent-disk mounts are root-owned, so a
# non-root app user cannot write RHESTRA_DATA_DIR=/data and the store fails
# to boot. The container is PaaS-isolated/ephemeral; root inside it only.
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-10000}/api/health" >/dev/null 2>&1 || exit 1
# Render injects $PORT (default 10000); never hardcode 3000 here.
CMD ["sh", "-c", "exec ./node_modules/.bin/next start -H 0.0.0.0 -p ${PORT:-10000}"]
