# Rhestra domain deployment — rhestra.aiazimara.com

Production deployment of the Rhestra Next.js app on the shared VPS
(57.130.80.158), behind Cloudflare DNS/proxy and the host nginx edge router.
Deployed 2026-12-11. Sanitized copies of the live VPS configs live in
`infrastructure/rhestra/` (`compose.yml`, `Caddyfile`, `Dockerfile`).
No secrets appear in this document or in that directory: the VPS `.env`
(chmod 600, generated on-host) and the Cloudflare token stay off-repo.

## Request path

```
browser ──HTTPS──▶ Cloudflare (proxied) ──HTTPS──▶ nginx edge :443 (SNI passthrough)
        ──▶ rhestra-edge Caddy 127.0.0.1:8499 ──▶ 127.0.0.1:3103 ──▶ rhestra-app:3000
browser ──HTTP───▶ Cloudflare ──HTTP──▶ nginx edge :80 (host map)
        ──▶ rhestra-edge Caddy 127.0.0.1:8099 ──▶ 301 https://rhestra.aiazimara.com/
```

- The shared nginx edge router (`edge-router-router-1`, host network, owns
  public :80/:443) forwards by maps in `/home/ubuntu/edge/nginx/edge.d/`:
  - `aiazimara.host.map`: `rhestra.aiazimara.com 127.0.0.1:8099;`
  - `aiazimara.sni.map`:  `rhestra.aiazimara.com 127.0.0.1:8499;`
- `rhestra-edge` is a per-project Caddy 2 container in **host network mode**
  with `default_bind 127.0.0.1` (same pattern as `tracewarden-edge`).
  A bridge + published-port variant was tried first and failed with
  Cloudflare **525**: Caddy's explicit `:8499` listener bound IPv6-only
  inside the container, so docker-proxy IPv4 forwards were reset
  (inside the container netns TLS worked; via the published port it did not).
- TLS terminates at Caddy with the shared **Cloudflare Origin CA wildcard
  cert** (`/etc/caddy/certs/aiazimara.com.{pem,key}`, mounted read-only) —
  the zone is Cloudflare-proxied, so ACME HTTP-01 cannot complete through it.
- Caddy preserves the SSE feed: `/api/stream*` uses `flush_interval -1`
  and unbounded read/write timeouts. Everything else proxies to the app.

## DNS (Cloudflare zone aiazimara.com)

| Name | Type | Content | Proxied | TTL |
|---|---|---|---|---|
| `rhestra.aiazimara.com` | A | `57.130.80.158` | yes | auto (1) |

Record id `3c1adac86f79d651ed5f7bd93d3da2dc`. This follows the existing
convention for every other app subdomain on the zone (e.g.
`tracewarden.aiazimara.com`), all proxied A records to the same VPS.
No pre-existing `rhestra` record existed; no other records were touched.

## VPS layout (`/mnt/data/rhestra/`, project `rhestra`)

| Path | Purpose |
|---|---|
| `compose.yml` | app + edge services (sanitized copy in `infrastructure/rhestra/`) |
| `Caddyfile` | edge site block (same) |
| `Dockerfile` | canonical multi-stage image (same; see disk note) |
| `.env` | chmod 600, generated on-host: `SESSION_SECRET`, `RHESTRA_CHAIN_MODE=preprod`, `NEXT_PUBLIC_SITE_URL`, `NODE_ENV` |
| `app/` | clean copy of `rhestra/` excluding `node_modules/`, `.next/`, `.data/`, `.env*` |
| `data/` | bind-mounted to `/app/.data` (JSON state `rhestra-state.json` persists here) |

- App: stock `node:22-alpine`, user `node`, `next start -p 3000`, published
  **127.0.0.1:3103 only**, `restart: unless-stopped`, Docker healthcheck on
  `/api/health`. Build-time `NEXT_PUBLIC_SITE_URL=https://rhestra.aiazimara.com`.
- Edge: `caddy:2-alpine`, host network, `restart: unless-stopped`, volumes
  `rhestra_caddy-data` / `rhestra_caddy-config` for `/data` + `/config`.
- Runtime env: `RHESTRA_CHAIN_MODE=preprod` (keyless Koios reads; see
  `docs/KEYS-SETUP.md`). Billing remains the disclosed sandbox ledger;
  transaction writes remain simulated — DNS/edge deployment does not change that.

### Disk note (why bind-mount instead of an image build)

At deploy time the root filesystem (Docker root `/var/lib/docker`) had only
~1.5 GB free (99% full), while `/mnt/data` had ~1.6 TB free. Building an
image on the root FS risked ENOSPC for co-hosted services, so the app was
built in place on `/mnt/data` inside a cached `node:22-alpine` container
(artifacts land on `/mnt/data`) and run from that bind mount. A
`docker builder prune -f` (unused build cache only, ~15 GB reclaimed in
Docker accounting) was run beforehand; no images, volumes, or other
projects' containers were pruned or touched. When root-disk pressure is
relieved, switch the `app` service to the `Dockerfile` image
(`build: {context: ./app, dockerfile: ../Dockerfile}`) — no other change.

## Update procedure

```bash
# 1. From a checkout of C:/RHESTRA, stage a clean copy (never sends secrets):
#    tar the rhestra/ tree excluding node_modules, .next, .data, .env.local,
#    scp it to the VPS, extract over /mnt/data/rhestra/app.
# 2. On the VPS, rebuild in place:
sudo docker run --rm -v /mnt/data/rhestra/app:/app -w /app \
  -e NEXT_PUBLIC_SITE_URL=https://rhestra.aiazimara.com \
  -e NEXT_TELEMETRY_DISABLED=1 \
  node:22-alpine sh -c 'npm ci --no-audit --no-fund && npm run build'
sudo chown -R ubuntu:ubuntu /mnt/data/rhestra/app   # container runs as user node (uid 1000)
# 3. Recreate the app (edge only if Caddyfile/compose changed):
cd /mnt/data/rhestra && sudo docker compose up -d app
# 4. Verify loopback, then public:
curl -s http://127.0.0.1:3103/api/health
curl -s https://rhestra.aiazimara.com/api/health
curl -s https://rhestra.aiazimara.com/api/chain
```

Expect `/api/health` chain mode to read `simulated` for the first seconds
after a cold start (empty tip cache), then flip to `preprod` once the
first Koios read lands; `/api/chain` reports the live preprod tip
(slot/block/epoch) matching `GET https://preprod.koios.rest/api/v1/tip`.

## Rollback

1. Stop serving: `cd /mnt/data/rhestra && sudo docker compose down`
   (state in `/mnt/data/rhestra/data/` and the built `app/` are preserved).
2. Remove the two edge map lines for `rhestra.aiazimara.com` from
   `/home/ubuntu/edge/nginx/edge.d/aiazimara.{host,sni}.map` (backups are
   `*.bak-rhestra-<ts>` next to them), then
   `docker exec edge-router-router-1 nginx -t && docker exec edge-router-router-1 nginx -s reload`.
3. Delete the DNS record `rhestra.aiazimara.com` (A, proxied) in Cloudflare,
   or leave it — with the edge gone it will 5xx at origin, so deletion is cleaner.
4. Nothing else was modified: no other containers, records, or edge routes
   (Tracewarden etc.) were touched by this deployment.

## Verified at deploy (2026-12-11)

- `https://rhestra.aiazimara.com/api/health` → 200, `mode: preprod`, epoch 330.
- `https://rhestra.aiazimara.com/api/chain` → 200, slot/block matching the
  direct Koios preprod tip at the same moment.
- Homepage `/` → 200 (122 KB, title “Commitment-Native Finance on Cardano · RHESTRA”);
  `http://` → 301 to https; `/api/stream` SSE ticks stream through the edge.
- `https://tracewarden.aiazimara.com/` → 200 before and after (undisturbed).
