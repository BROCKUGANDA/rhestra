#!/usr/bin/env node
/**
 * One-command Resend onboarding for Rhestra branded mail.
 *
 *   RESEND_API_KEY=re_... node scripts/setup-resend.mjs [--dry-run] [--test-to you@x.com]
 *
 * Creates the sending domain (rhestra.aiazimara.com) in Resend, adds
 * the returned DKIM/SPF/MX records to Cloudflare (zone aiazimara.com,
 * cf CLI must be authenticated), polls verification, then optionally
 * sends a test email. Idempotent: existing domain/records are reused.
 * The API key is read from env only — never commit it, never log it.
 */
import { execFileSync } from "node:child_process";

const API = "https://api.resend.com";
const DOMAIN = process.env.RESEND_DOMAIN?.trim() || "rhestra.aiazimara.com";
const ZONE = process.env.CF_ZONE?.trim() || "aiazimara.com";
const KEY = process.env.RESEND_API_KEY?.trim() || "";
const DRY = process.argv.includes("--dry-run");
const testTo =
  (process.argv.find((a) => a.startsWith("--test-to=")) ?? "").split("=")[1] ||
  process.env.RHESTRA_CONTACT_EMAIL ||
  "otemaach@gmail.com";

async function resend(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json, text };
}

function cf(args) {
  return execFileSync("cf", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

async function main() {
  if (!KEY && !DRY) {
    console.error("Set RESEND_API_KEY (from resend.com → API Keys). Aborting.");
    process.exit(2);
  }
  console.log(`domain: ${DOMAIN}  zone: ${ZONE}  dry-run: ${DRY}`);

  if (DRY) {
    console.log("dry-run: would POST /domains, then create returned DKIM/SPF/MX records in Cloudflare (proxied=false, ttl=300), poll verification, send test mail.");
    return;
  }

  // 1) Create (or fetch existing) domain
  let created = await resend("POST", "/domains", { name: DOMAIN });
  if (created.status === 422 && /already/i.test(created.text)) {
    const list = await resend("GET", "/domains");
    const found = (list.json?.data ?? []).find((d) => d.name === DOMAIN);
    if (!found) throw new Error(`domain exists but not listed: ${created.text.slice(0, 200)}`);
    created = await resend("GET", `/domains/${found.id}`);
  }
  if (created.status >= 400) throw new Error(`create domain failed (${created.status}): ${created.text.slice(0, 300)}`);
  const domain = created.json?.data ?? created.json;
  console.log(`domain id: ${domain.id}  status: ${domain.status}`);
  const records = domain.records ?? [];
  if (!records.length) throw new Error("Resend returned no DNS records; check domain response.");

  // 2) Cloudflare records (skip existing name+type)
  const existing = JSON.parse(cf(["dns", "records", "list", "-z", ZONE]));
  const have = new Set(existing.map((r) => `${r.type}:${r.name}`));
  for (const rec of records) {
    const name = rec.name; // relative to zone apex for most; Resend returns full-ish names periodically — normalize below
    const fqdn = name.endsWith(ZONE) ? name : `${name}.${ZONE}`;
    const rel = fqdn.slice(0, -(ZONE.length + 1)) || "@";
    const key = `${rec.type}:${fqdn}`;
    // Cloudflare list returns FQDNs in `name`
    const exists = [...have].some((h) => h === `${rec.type}:${fqdn}`);
    if (exists) { console.log(`skip existing ${rec.type} ${fqdn}`); continue; }
    const body = {
      type: rec.type,
      name: rel,
      content: rec.value,
      ttl: 300,
      proxied: false,
      ...(rec.type === "MX" ? { priority: Number(rec.priority ?? 10) } : {}),
    };
    cf(["dns", "records", "create", "-z", ZONE, "--body", JSON.stringify(body)]);
    console.log(`created ${rec.type} ${fqdn}`);
    void key;
  }

  // 3) Poll verification (DNS propagation: usually minutes)
  for (let i = 0; i < 20; i++) {
    const cur = await resend("GET", `/domains/${domain.id}`);
    const status = cur.json?.status ?? cur.json?.data?.status;
    console.log(`verification[${i}]: ${status}`);
    if (status === "verified") break;
    if (i === 19) console.log("not verified yet — DNS propagation can take up to a few hours; re-run this script to re-check (idempotent).");
    await new Promise((r) => setTimeout(r, 30_000));
  }

  // 4) Test email
  const send = await resend("POST", "/emails", {
    from: `Rhestra <noreply@${DOMAIN}>`,
    to: [testTo],
    subject: "Rhestra mail check — sending domain verified",
    html: "<p>Your Rhestra sending domain is verified. Transactional mail (signups, invoices, commitment lifecycle) will come from this address.</p>",
    text: "Your Rhestra sending domain is verified. Transactional mail (signups, invoices, commitment lifecycle) will come from this address.",
  });
  console.log(`test email -> ${testTo}: status ${send.status} ${send.json?.id ?? send.text.slice(0, 160)}`);
}

main().catch((e) => {
  console.error(`setup-resend failed: ${e.message}`);
  process.exit(1);
});
