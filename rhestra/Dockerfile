# RHESTRA — subdir-context variant of ../Dockerfile.
# Use this when the Render service's Root Directory / Docker Build Context
# is rhestra/ instead of the repo root (then Dockerfile Path = ./Dockerfile
# resolves inside this folder). Contents mirror the root image; only the
# COPY paths differ because the build context is this directory.
# Keep in sync with ../Dockerfile.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . ./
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
CMD ["sh", "-c", "exec ./node_modules/.bin/next start -H 0.0.0.0 -p ${PORT:-10000}"]
