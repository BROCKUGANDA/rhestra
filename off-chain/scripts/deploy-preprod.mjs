// Preprod deployment prep: derive every blueprint validator's script hash /
// address and print a deployment manifest. DRY-RUN BY DEFAULT — no keys, no
// network, no writes. Submission happens only when ALL of these hold:
//   --submit flag
//   RHSTRA_PREPROD_MNEMONIC (words) OR RHSTRA_PREPROD_WALLET_FILE (JSON
//     { "mnemonic": [...] } or plain whitespace-separated words)
//   KOIOS_PREPROD_KEY or DEMETER_KEY / DEMETER_API_KEY
//   (commitment.spend additionally needs PREPROD_SYSTEM_START_MS +
//    PREPROD_SLOT_LENGTH_MS to apply its parameters; without them its
//    manifest entry is the unparameterised code and submit skips it)
// Deployment = one reference-script UTxO per validator (script published
// on-chain; spending/minting logic itself is exercised by the builders).
// Deployed live on preprod 2026-12-12: commitment.commitment.spend
// (parameterised) tx 1e52193c84a16abab0f539917c905d0f52260ecf7090ab3d98244dcf5276e862
// (block 5521386), script hash 1c7667372a27c2ccf0b12e7a5811ecffb6a929f06c061c39364a8ff3.
// Giftcard validators are per-instance parameterised and intentionally not
// deployed unparameterised (scope with RHESTRA_DEPLOY_ONLY).
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyParamsToScript,
  KoiosProvider,
  BlockfrostProvider,
  MeshWallet,
  TxBuilder,
  output,
  serializePlutusScript,
  resolvePlutusScriptHash,
} from "@meshsdk/core";

// Same blueprint resolution as scripts/bundle-blueprint.mjs (the bundle
// pattern): ../../blueprint/plutus.json relative to this file.
const here = dirname(fileURLToPath(import.meta.url));
const blueprintPath = resolve(here, "..", "..", "blueprint", "plutus.json");

// CARDANO_NETWORK=mainnet selects mainnet (network id 1, mainnet hosts/keys);
// anything else stays preprod (network id 0) — the historical default.
const MAINNET = (process.env.CARDANO_NETWORK ?? "").trim().toLowerCase() === "mainnet";
const NETWORK_ID = MAINNET ? 1 : 0;
const NETWORK_NAME = MAINNET ? "mainnet" : "preprod";
// Mesh KoiosProvider network ids: "preprod" | "api" (mainnet -> api.koios.rest).
const KOIOS_NETWORK = MAINNET ? "api" : "preprod";
const LANGUAGE_VERSION = "V3";

function loadBlueprint() {
  if (!existsSync(blueprintPath)) {
    throw new Error(
      `Blueprint not found at ${blueprintPath}. Build on-chain first: just onchain-build`,
    );
  }
  return JSON.parse(readFileSync(blueprintPath, "utf-8"));
}

function purposeOf(title) {
  const last = title.split(".").pop() ?? "";
  return ["spend", "mint", "withdraw"].includes(last) ? last : "other";
}

function commitmentParams() {
  // Mainnet linearised start mirrors rhestra genesis.ts defaults
  // (1596059091000 - 4492800*1000); preprod keeps env-only (historical).
  const start = MAINNET
    ? (process.env.MAINNET_SYSTEM_START_MS ?? "1591566291000")
    : process.env.PREPROD_SYSTEM_START_MS;
  const len = MAINNET
    ? (process.env.MAINNET_SLOT_LENGTH_MS ?? "1000")
    : process.env.PREPROD_SLOT_LENGTH_MS;
  if (start && len) return [BigInt(start), BigInt(len)];
  return null;
}

/** Script code actually deployed for a validator (params applied when known). */
function deployedCode(validator) {
  const params = commitmentParams();
  if (params && validator.title.endsWith("commitment.spend")) {
    return { code: applyParamsToScript(validator.compiledCode, params), parameterised: true };
  }
  return { code: validator.compiledCode, parameterised: false };
}

function manifestEntry(validator) {
  const { code, parameterised } = deployedCode(validator);
  const { address } = serializePlutusScript(
    { code, version: LANGUAGE_VERSION },
    undefined,
    NETWORK_ID,
  );
  return {
    validator: validator.title,
    purpose: purposeOf(validator.title),
    parameters: (validator.parameters ?? []).map((p) => p.title),
    parameterised,
    scriptHash: resolvePlutusScriptHash(address),
    scriptAddress: address,
    compiledCodeBytes: Math.floor(code.length / 2),
  };
}

function printManifest(blueprint, entries) {
  console.log("RHESTRA preprod deployment manifest (dry-run)");
  console.log(`  blueprint:        ${blueprintPath}`);
  console.log(`  title:            ${blueprint.preamble?.title ?? "(unknown)"}`);
  console.log(`  plutusVersion:    ${blueprint.preamble?.plutusVersion ?? "(unknown)"}`);
    console.log(`    network:        ${NETWORK_NAME} (id ${NETWORK_ID})`);
  console.log(`  validators:       ${entries.length}`);
  for (const e of entries) {
    console.log("");
    console.log(`  ${e.validator}  [${e.purpose}]`);
    console.log(`    script hash:    ${e.scriptHash}`);
    console.log(`    script address: ${e.scriptAddress}`);
    console.log(
      `    parameters:     ${e.parameters.length ? e.parameters.join(", ") : "(none)"}` +
        (e.parameterised ? " (applied from genesis env/defaults)" : " (unparameterised)"),
    );
    console.log(`    compiled bytes: ${e.compiledCodeBytes}`);
  }
}

function walletWords() {
  const mnemonic = (
    MAINNET
      ? (process.env.RHSTRA_MAINNET_MNEMONIC ?? process.env.RHSTRA_PREPROD_MNEMONIC)
      : process.env.RHSTRA_PREPROD_MNEMONIC
  )?.trim();
  if (mnemonic) return mnemonic.split(/\s+/);
  const file = MAINNET
    ? (process.env.RHSTRA_MAINNET_WALLET_FILE ?? process.env.RHSTRA_PREPROD_WALLET_FILE)
    : process.env.RHSTRA_PREPROD_WALLET_FILE;
  if (file && existsSync(file)) {
    const raw = readFileSync(file, "utf-8").trim();
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.mnemonic)) return parsed.mnemonic;
    } catch {
      /* plain words file */
    }
    return raw.split(/\s+/);
  }
  return null;
}

function providerKey() {
  if (MAINNET) {
    // Koios JWT is cross-network (verified live); Demeter mainnet has its own key.
    return (
      process.env.KOIOS_MAINNET_KEY?.trim() ||
      process.env.KOIOS_PREPROD_KEY?.trim() ||
      process.env.DEMETER_MAINNET_KEY?.trim() ||
      process.env.DEMETER_API_KEY?.trim() ||
      null
    );
  }
  return (
    process.env.KOIOS_PREPROD_KEY?.trim() ||
    process.env.DEMETER_KEY?.trim() ||
    process.env.DEMETER_API_KEY?.trim() ||
    null
  );
}

async function submitDeployments(entries, blueprint) {
  const key = providerKey();
  const words = walletWords();
  const useKoios = MAINNET
    ? Boolean(process.env.KOIOS_MAINNET_KEY?.trim() || process.env.KOIOS_PREPROD_KEY?.trim())
    : Boolean(process.env.KOIOS_PREPROD_KEY?.trim());
  const provider = useKoios
    ? new KoiosProvider(KOIOS_NETWORK, key)
    : new BlockfrostProvider(
        `https://${key}.cardano-${NETWORK_NAME}.blockfrost-m1.dmtr.host/api/v0`,
      );
  const wallet = new MeshWallet({
    networkId: NETWORK_ID,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const walletAddress = await wallet.getChangeAddress();
  console.log(`\nDeploying reference scripts from wallet ${walletAddress.slice(0, 24)}...`);

  // Optional scoping: RHESTRA_DEPLOY_ONLY="commitment.commitment.spend"
  // (comma-separated titles) deploys only those validators. Unset = all.
  const only = (process.env.RHESTRA_DEPLOY_ONLY ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const byTitle = new Map(entries.map((e) => [e.validator, e]));
  for (const validator of blueprint.validators) {
    const entry = byTitle.get(validator.title);
    if (!entry || entry.purpose === "other") {
      console.log(`  skip ${validator.title} (else/other entries carry no code)`);
      continue;
    }
    if (only.length && !only.includes(validator.title)) {
      console.log(`  skip ${validator.title} (not in RHESTRA_DEPLOY_ONLY)`);
      continue;
    }
    if (validator.title.endsWith("commitment.spend") && !entry.parameterised) {
      console.log(
        `  skip ${validator.title}: needs ${MAINNET ? "MAINNET" : "PREPROD"}_SYSTEM_START_MS + ${MAINNET ? "MAINNET" : "PREPROD"}_SLOT_LENGTH_MS`,
      );
      continue;
    }
    const { code } = deployedCode(validator);
    const builder = new TxBuilder({ network: NETWORK_NAME, provider });
    const built = await builder.build(
      [
        output({
          address: walletAddress,
          value: {},
          scriptRef: { code, version: LANGUAGE_VERSION },
        }),
      ],
      { payer: wallet },
    );
    await built.sign();
    await built.submit();
    console.log(`  deployed ${validator.title} -> tx ${built.txHash}`);
  }
}

async function main() {
  const blueprint = loadBlueprint();
  const entries = blueprint.validators.map(manifestEntry);
  printManifest(blueprint, entries);

  if (!process.argv.includes("--submit")) {
    console.log(
      "\nDry-run only: no keys read for submission, no network writes. " +
        "Add --submit with RHSTRA_PREPROD_MNEMONIC (or RHSTRA_PREPROD_WALLET_FILE) " +
        "and KOIOS_PREPROD_KEY or DEMETER_KEY to deploy.",
    );
    return;
  }

  const missing = [];
  if (!walletWords()) missing.push("RHSTRA_PREPROD_MNEMONIC or RHSTRA_PREPROD_WALLET_FILE");
  if (!providerKey()) missing.push(MAINNET ? "KOIOS_MAINNET_KEY/KOIOS_PREPROD_KEY or DEMETER_MAINNET_KEY" : "KOIOS_PREPROD_KEY or DEMETER_KEY");
  if (missing.length) {
    console.error(`\nRefusing to submit: missing ${missing.join(", ")}. Nothing sent.`);
    process.exit(2);
  }
  await submitDeployments(entries, blueprint);
}

main().catch((err) => {
  console.error(`deploy-preprod failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
