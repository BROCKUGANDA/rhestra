# Rhestra developer entrypoints. The Next.js app lives in ./rhestra.
# Aiken validators live in ./on-chain (blueprint in ./blueprint/, spec in
# ./spec/); the `onchain-*` recipes below cover them. See AUDIT-REPORT.md.

set shell := ["bash", "-cu"]

# Start the frontend (dev server on http://localhost:3000)
frontend:
    cd rhestra && npm run dev

# Production build of the frontend
build:
    cd rhestra && npm run build

# Unit tests (vitest: waterfall conservation, refunds, transition matrix)
test:
    cd rhestra && npx vitest run

# Production server (build first) on http://localhost:3000
start:
    cd rhestra && npm run start

# End-to-end verification against a running server on :3000.
# Requires fresh state: stop the server, delete rhestra/.data, restart, then run.
# NOTE: both suites sign in via POST /api/session (demo harness). That
# endpoint is disabled by default (404) unless the SERVER process was
# booted with RHESTRA_DEMO_SESSIONS=enabled — plus
# RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true when serving a production build
# (`npm run start` sets NODE_ENV=production). Boot the server with e.g.:
#   RHESTRA_DEMO_SESSIONS=enabled RHESTRA_DEMO_SESSIONS_ALLOW_PROD=true SESSION_SECRET=<32+ chars> npm run start
# (PowerShell: $env:RHESTRA_DEMO_SESSIONS="enabled"; $env:RHESTRA_DEMO_SESSIONS_ALLOW_PROD="true")
# Setting the env here (on the script process) does nothing.
verify:
    node scripts/verify_production.mjs
    node scripts/verify_protocol.mjs

# --- On-chain (Aiken validators in ./on-chain; `aiken` on PATH, else this host's ~/.local/bin/aiken.exe) ---

# Build validators and refresh the CIP-57 blueprint at ./blueprint/plutus.json
onchain-build:
    cd on-chain && { aiken build || /mnt/c/Users/HP/.local/bin/aiken.exe build; }
    cp -f on-chain/plutus.json blueprint/plutus.json

# Run all Aiken checks (unit tests for commitment + giftcard validators)
onchain-test:
    cd on-chain && { aiken check || /mnt/c/Users/HP/.local/bin/aiken.exe check; }

# --- Off-chain (MeshJS builders in ./off-chain) ---

# Run the off-chain builders test suite (vitest; pretest re-bundles ../blueprint/plutus.json)
offchain-test:
    cd off-chain && { npx vitest run || cmd.exe /c npx vitest run; }
