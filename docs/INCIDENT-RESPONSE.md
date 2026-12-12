# RHESTRA — Incident Response Runbook

Operational only; no SLAs are promised or implied. Sources cited per section.
Last updated 2026-12-12.

## 1. Deploy failure / rollback

Deploy path (remote `.github/workflows/deploy.yml` on
`BROCKUGANDA/rhestra`, fetched via `gh api` 2026-12-12 — the file is not in
this local checkout):

- Runs ONLY on self-hosted runner `rhestra-vps-1` (labels `self-hosted,
  linux, rhestra`). Never retarget to `ubuntu-latest`: the VPS holds prod
  secrets. Triggers: manual dispatch with `confirm=DEPLOY`, or `v*` tag push.
  Concurrency group `deploy-production`, `cancel-in-progress: false`.
- Steps: rsync `rhestra/` to `/mnt/data/rhestra/app` (excludes
  `node_modules/.next/.data/.env*`), rebuild in `node:22-alpine`
  (`npm ci && npm run build`), `chown ubuntu:ubuntu`,
  `docker compose -p rhestra -f /mnt/data/rhestra/compose.yml up -d
  --force-recreate app` (force-recreate is required in the bind-mount model),
  then health gate: 20 attempts x 5s against `127.0.0.1:3103/api/health`,
  requires HTTP 200 + `"ok":true`. `chain.mode` is deliberately NOT asserted
  (may read `simulated` on cold start).
- If the health gate fails: the job exits 1 and prints the last health
  response + `docker compose ps`. Inspect logs on the VPS, fix forward or
  redeploy the previous good build (previous `v*` tag via dispatch/tag).
  HONEST GAP: no automated `PREVIOUS_TAG` rollback step exists in the
  workflow as fetched 2026-12-12 (139 lines, no rollback step); rollback is
  "redeploy previous build". Full stop/unpublish procedure:
  `docs/DOMAIN-DEPLOYMENT.md` "Rollback" (compose down, remove edge map
  lines, optional DNS deletion; state in `/mnt/data/rhestra/data/` preserved).

## 2. VPS / runner outage (worked example, 2026-12-12)

Timeline (UTC, probes from operator machine):

- Pre-outage baseline: app `StartedAt 2026-12-11T18:19:37Z`, container id
  prefix `f0266d911319` (per incident brief).
- 06:59:06Z deploy run `48944469476` created, queued (job
  `Deploy frontend to VPS`, never picked up).
- 08:03:27Z probe: SSH `ubuntu@57.130.80.158` (key `~/.ssh/crucible-vps`)
  connect timeout (exit 255); `https://rhestra.aiazimara.com/api/health`
  HTTP 522; `/api/chain` timeout; runner `rhestra-vps-1` = `offline`.
- 08:04:27Z re-probe: SSH timeout again; health timeout (000); direct
  origin `https://57.130.80.158` timeout; runner still offline; run still
  `queued`. Host unreachable at network level (not an app-level failure).

Response steps when this recurs: (1) check VPS provider console/power and
security group first — SSH timeout + origin 443 timeout + offline runner
together mean host/network, not the app; (2) do not re-dispatch deploys or
retarget the workflow while the runner is offline (queued runs wait; they
are not lost); (3) once the runner returns, check run state: if the queued
run expired/cancelled, re-dispatch `gh workflow run deploy.yml --repo
BROCKUGANDA/rhestra -f confirm=DEPLOY` and watch to completion; (4) verify
recovery by container `StartedAt`/id change vs baseline, `/api/health`,
`/api/chain` public values, and unauthenticated `POST /api/chain/publish`
status only (expect 404 disabled or 401). No VPS config edits are made as
part of deploy recovery probing.

## 3. Submission-timeout reconciliation (`submit_uncertain`)

- Symptom: `POST /api/chain/publish` returns 502 `{error:"submit_uncertain"}`
  (`docs/ONCHAIN-PUBLISH.md`; `rhestra/src/app/api/chain/publish/route.ts:142`).
- Rule: NEVER auto-resubmit. The UI shows reconcile guidance.
- Action: take the commitment id, check the operator wallet's recent txs /
  explorer for the script address activity; if a matching lock tx exists,
  record its hash on the engine commitment (`onchainTxHash`/`txs` publish
  entry is stamped only on confirmed success). If no tx exists after the
  provider settles, a fresh publish attempt is an operator decision.
  Automated reconciliation polling is follow-up scope, not built.

## 4. Provider outage (Demeter -> Koios fallback)

- Publish path: Demeter key (env or key file) builds a Blockfrost provider
  on `https://<key>.cardano-preprod.blockfrost-m1.dmtr.host/api/v0`; absent
  that, `KOIOS_PREPROD_KEY` selects `KoiosProvider("preprod", key)`
  (`rhestra/src/server/chain/operator-wallet.ts:117-146`). Provider auth
  failure answers 503; no wallet/key material is logged or returned.
- Read path: Koios reader keeps last-good tip; on failure it logs a warning
  and falls back to the simulated chain (`rhestra/src/server/koios.ts:147-156`).
  If both Demeter and Koios fail, publish is unavailable (503) while reads
  degrade to simulated — say so, do not present simulated tips as live.

## 5. Key compromise rotation

Operator wallet (preprod publish): stop the app or disable publish (remove
operator env/file so the endpoint returns 404), drain/rotate the wallet to a
new mnemonic stored outside the repo (mode 600, e.g.
`/home/vader/rhestra-preprod-wallet/`), update env (`RHSTRA_OPERATOR_MNEMONIC`
or `RHESTRA_OPERATOR_WALLET_FILE`) + Demeter/Koios keys, restart, verify with
one Draft publish. Never paste secrets into tickets/chat/logs
(`docs/ONCHAIN-PUBLISH.md` security notes).
Session secret: set a new `SESSION_SECRET` (≥32 chars; prod refuses the dev
default) and restart — existing session cookies stop validating against the
new HMAC key (`AUDIT-REPORT.md` 4.4 describes the fail-fast behaviour).
Treat any previously exposed mnemonic as burned; a rotated-out wallet that
was funded must be assumed drained.

## 6. DB store corruption (.data backup/restore)

- The store backs a corrupt `rhestra-state.json` up to
  `rhestra-state.json.corrupt-<ts>` and logs before reseeding
  (`rhestra/src/server/store.ts:76-104`) — silent data loss is prevented,
  but reseeding means state after the corrupt point is lost.
- Action: stop the app, preserve the `.corrupt-*` file, restore the last
  known-good copy of `.data/` (host bind mount `/mnt/data/rhestra/data/` on
  the VPS) over `rhestra-state.json`, verify structural load (server logs),
  then restart. The Postgres projection is write-only in phase 1 and is NOT
  a restore source (`MIGRATION-POSTGRES-REDIS.md`: reads stay on JSON).
