// Credential-readiness probe for preprod deployment (diagnostic only).
// Prints SET/UNSET by env NAME and HTTP statuses; NEVER prints secret
// values, mnemonics, or key material (not even prefixes). The only values
// printed are public chain data (Koios tip, deployer address balance).
// Exit code 0 always except hard crashes (probe is diagnostic).
// Gate names mirror off-chain/scripts/deploy-preprod.mjs (providerKey /
// walletWords) and DEPLOYMENT.md's unblock checklist.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const TIMEOUT_MS = 10_000;
const DEFAULT_DEPLOYER_ADDRESS =
  "addr_test1qrcqxvd8enz2pcxuc5xlcc6cce37mt76x98c722y5v9y2976pygl6z8hqhnds700tmp46y3rpmz67qk5d2g54mzexntqmanyy6";
// Demeter preprod Blockfrost route per docs/KEYS-SETUP.md §2/§5 (verified
// 2026-12-11): fixed host `cardano-preprod.blockfrost-m1.dmtr.host`, the
// port key sent as the `project_id` header (NOT a subdomain / key-in-host
// URL, so no secret can leak via a logged URL). The preprod port's network
// is chosen at port creation in the Demeter console.
const DEMETER_LATEST_URL =
  "https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0/blocks/latest";

const ENV_NAMES = [
  "KOIOS_PREPROD_KEY",
  "KOIOS_PROJECT_ID",
  "DEMETER_KEY",
  "DEMETER_API_KEY",
  "DEMETER_PROJECT_ID",
  "DEMETER_MAINNET_KEY",
  "RHSTRA_PREPROD_MNEMONIC",
  "RHSTRA_PREPROD_WALLET_FILE",
  "PREPROD_SYSTEM_START_MS",
  "PREPROD_SLOT_LENGTH_MS",
];

const isSet = (name) => Boolean(process.env[name]?.trim());

// Parse rhestra/.env.local for NAMES only. Values are kept in memory solely
// so a Koios key found there can be used for the probe; never printed.
function readLocalEnv() {
  const path = resolve(here, "..", "..", "rhestra", ".env.local");
  const result = { present: existsSync(path), values: new Map() };
  if (!result.present) return result;
  for (const line of readFileSync(path, "utf-8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m && m[2].trim() !== "") result.values.set(m[1], m[2].trim().replace(/^["']|["']$/g, ""));
  }
  return result;
}

async function fetchBounded(url, init = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Lovelace (string/BigInt) -> ADA string, exact (no float).
function lovelaceToAda(lovelace) {
  const neg = lovelace < 0n;
  const abs = neg ? -lovelace : lovelace;
  const whole = abs / 1_000_000n;
  const frac = String(abs % 1_000_000n).padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

async function main() {
  console.log("STATUS preprod credential readiness (values never printed)");
  console.log("");

  console.log("Env presence (process environment, by name):");
  for (const name of ENV_NAMES) {
    console.log(`  ${name}: ${isSet(name) ? "SET" : "UNSET"}`);
  }
  console.log(
    `  RHSTRA_PREPROD_ADDRESS: ${isSet("RHSTRA_PREPROD_ADDRESS") ? "SET" : "UNSET"} (optional; default deployer address used when unset)`,
  );

  const local = readLocalEnv();
  console.log("");
  console.log("rhestra/.env.local:");
  if (!local.present) {
    console.log("  file: absent");
    console.log("  KOIOS_PREPROD_KEY: UNSET");
    console.log("  RHESTRA_CHAIN_MODE: UNSET");
  } else {
    console.log("  file: present");
    console.log(`  KOIOS_PREPROD_KEY: ${local.values.has("KOIOS_PREPROD_KEY") ? "SET" : "UNSET"}`);
    console.log(`  RHESTRA_CHAIN_MODE: ${local.values.has("RHESTRA_CHAIN_MODE") ? "SET" : "UNSET"}`);
  }

  const koiosKey = process.env.KOIOS_PREPROD_KEY?.trim() || local.values.get("KOIOS_PREPROD_KEY") || null;
  const demeterKey =
    process.env.DEMETER_KEY?.trim() || process.env.DEMETER_API_KEY?.trim() || null;

  console.log("");
  console.log("Koios preprod probe:");
  let tipStatus = null;
  try {
    const res = await fetchBounded("https://preprod.koios.rest/api/v1/tip");
    tipStatus = res.status;
    console.log(`  GET /tip: HTTP ${res.status}`);
    if (res.ok) {
      const body = await res.json().catch(() => null);
      const tip = Array.isArray(body) ? body[0] : body;
      if (tip && typeof tip === "object") {
        console.log(
          `  tip: epoch_no=${tip.epoch_no ?? "unknown"} abs_slot=${tip.abs_slot ?? "unknown"} block_height=${tip.block_height ?? "unknown"}`,
        );
      }
    }
  } catch (err) {
    console.log(`  GET /tip: ERROR ${err instanceof Error ? err.name : "UnknownError"}`);
  }
  let koiosReady = false;
  let balanceLovelace = null; // BigInt when known
  if (koiosKey) {
    const address =
      process.env.RHSTRA_PREPROD_ADDRESS?.trim() || DEFAULT_DEPLOYER_ADDRESS;
    try {
      const res = await fetchBounded("https://preprod.koios.rest/api/v1/address_info", {
        method: "POST",
        // x-api-key per spec, plus Authorization: Bearer — the header Mesh's
        // KoiosProvider (the actual deploy path) sends. Verified live: Koios
        // silently ignores an invalid x-api-key (keyless 200), while an
        // invalid Bearer token gets 403, so both are sent to make a bogus
        // key fail the probe instead of passing as keyless.
        headers: { "content-type": "application/json", "x-api-key": koiosKey, authorization: `Bearer ${koiosKey}` },
        body: JSON.stringify({ _addresses: [address] }),
      });
      console.log(`  POST /address_info (keyed): HTTP ${res.status}`);
      if (res.ok) {
        koiosReady = true;
        const body = await res.json().catch(() => null);
        const rows = Array.isArray(body) ? body : [];
        if (rows.length === 0) {
          balanceLovelace = 0n; // unfunded address: Koios returns []
        } else {
          try {
            balanceLovelace = BigInt(rows[0]?.balance ?? "0");
          } catch {
            balanceLovelace = null;
          }
        }
        if (balanceLovelace !== null) {
          console.log(`  deployer balance: ${lovelaceToAda(balanceLovelace)} ADA`);
        }
      }
    } catch (err) {
      console.log(`  POST /address_info (keyed): ERROR ${err instanceof Error ? err.name : "UnknownError"}`);
    }
  } else {
    console.log("  POST /address_info (keyed): skipped (no KOIOS_PREPROD_KEY set)");
  }

  console.log("");
  console.log("Demeter preprod probe:");
  let demeterReady = false;
  if (demeterKey) {
    try {
      const res = await fetchBounded(DEMETER_LATEST_URL, {
        headers: { project_id: demeterKey },
      });
      demeterReady = res.ok;
      console.log(`  GET Blockfrost /blocks/latest: HTTP ${res.status}`);
    } catch (err) {
      // Error name only — never a URL or header value.
      console.log(`  GET Blockfrost /blocks/latest: ERROR ${err instanceof Error ? err.name : "UnknownError"}`);
    }
  } else {
    console.log("  skipped (neither DEMETER_KEY nor DEMETER_API_KEY set)");
  }

  const walletPresent = isSet("RHSTRA_PREPROD_MNEMONIC") || isSet("RHSTRA_PREPROD_WALLET_FILE");
  const genesisPresent = isSet("PREPROD_SYSTEM_START_MS") && isSet("PREPROD_SLOT_LENGTH_MS");
  const providerReady = koiosReady || demeterReady;
  const funded = balanceLovelace !== null && balanceLovelace > 0n;
  const ready = providerReady && walletPresent && genesisPresent && funded;

  const missing = [];
  if (!koiosKey && !demeterKey) missing.push("KOIOS_PREPROD_KEY or DEMETER_KEY or DEMETER_API_KEY");
  if (!walletPresent) missing.push("RHSTRA_PREPROD_MNEMONIC or RHSTRA_PREPROD_WALLET_FILE");
  if (!isSet("PREPROD_SYSTEM_START_MS")) missing.push("PREPROD_SYSTEM_START_MS");
  if (!isSet("PREPROD_SLOT_LENGTH_MS")) missing.push("PREPROD_SLOT_LENGTH_MS");

  console.log("");
  console.log("Verdict:");
  console.log(`  DEPLOY-READY provider Koios: ${koiosReady ? "yes" : "no"}`);
  console.log(`  DEPLOY-READY provider Demeter: ${demeterReady ? "yes" : "no"}`);
  console.log(
    balanceLovelace !== null
      ? `  WALLET funded: ${funded ? "yes" : "no"} (${lovelaceToAda(balanceLovelace)} ADA)`
      : `  WALLET funded: ${funded ? "yes" : "no"}`,
  );
  console.log(`  VERDICT: ${ready ? "READY" : "NOT READY"}`);
  console.log(
    missing.length
      ? `  Missing env: ${missing.join(", ")}`
      : "  Missing env: none",
  );
  if (!missing.length && !ready) {
    const why = [
      !providerReady && "no provider key authenticated (see HTTP statuses above)",
      !funded && "deployer wallet not funded (or balance unknown)",
    ].filter(Boolean);
    console.log(`  Blocking: ${why.join("; ")}`);
  }
}

main().catch((err) => {
  // Hard crash path only; diagnostic probes above never throw out.
  console.error(`check-preprod-keys crashed: ${err instanceof Error ? err.name : "UnknownError"}`);
  process.exit(1);
});
