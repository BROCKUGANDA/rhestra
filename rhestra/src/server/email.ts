import { config } from "@/server/config";
import { logger } from "@/server/logger";
import { accountEmailsForOrg } from "@/server/accounts";

const log = logger("email");

/**
 * Transactional email via Resend (https://api.resend.com/emails).
 * Free-tier friendly, no SDK dependency (plain fetch). Everything is
 * fail-soft: unconfigured (no RESEND_API_KEY) or provider errors log
 * and return { ok:false } — email must never break the request path.
 * Senders use the branded domain (EMAIL_FROM, default
 * Rhestra <noreply@rhestra.aiazimara.com>); owner copies go to
 * RHESTRA_CONTACT_EMAIL.
 */

export interface SendEmailInput {
  to: string | string[];
  /** Additional recipients (Resend `cc`). Deduplicated against `to`. */
  cc?: string | string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}

export interface EmailDeps {
  apiKey?: string;
  from?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface SendEmailResult {
  ok: boolean;
  skipped?: boolean;
  id?: string;
  error?: string;
}

export async function sendEmail(input: SendEmailInput, deps: EmailDeps = {}): Promise<SendEmailResult> {
  const apiKey = deps.apiKey ?? config.resendApiKey;
  if (!apiKey) {
    log.debug("email skipped (RESEND_API_KEY unset)", { subject: input.subject });
    return { ok: false, skipped: true };
  }
  const from = deps.from ?? config.emailFrom;
  const doFetch = deps.fetchImpl ?? fetch;
  const to = Array.isArray(input.to) ? [...new Set(input.to)] : input.to;
  const cc = [...new Set(Array.isArray(input.cc) ? input.cc : input.cc ? [input.cc] : [])].filter(
    (e) => !(Array.isArray(to) ? to.includes(e) : to === e)
  );
  try {
    const res = await doFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to,
        ...(cc.length ? { cc } : {}),
        subject: input.subject,
        html: input.html,
        text: input.text,
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(deps.timeoutMs ?? 10_000),
    });
    const body = (await res.json().catch(() => null)) as { id?: string; message?: string } | null;
    if (!res.ok) {
      log.warn("email send failed", { status: res.status, detail: body?.message?.slice(0, 160) });
      return { ok: false, error: body?.message ?? `provider_${res.status}` };
    }
    return { ok: true, id: body?.id };
  } catch (err) {
    log.warn("email send threw", { detail: err instanceof Error ? err.message.slice(0, 160) : "unknown" });
    return { ok: false, error: "network" };
  }
}

/* ---------- branded templates (match site: basalt bg, gradient accent) ---------- */

const SITE = "https://rhestra.aiazimara.com";

function layout(title: string, bodyHtml: string, cta?: { label: string; url: string }): string {
  return `<!doctype html>
<html><body style="margin:0;background:#0B0E14;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#E8ECF3">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <div style="font-size:13px;letter-spacing:2px;color:#8FF0D0;font-weight:700">RHESTRA</div>
    <div style="font-size:12px;color:#7C8698;margin-bottom:20px">Commitment-native finance</div>
    <h1 style="font-size:22px;line-height:1.3;margin:0 0 14px">${title}</h1>
    <div style="font-size:14px;line-height:1.65;color:#B9C2D4">${bodyHtml}</div>
    ${cta ? `<p style="margin:24px 0"><a href="${cta.url}" style="background:linear-gradient(90deg,#9B87FF,#6DE3FF);color:#0B0E14;font-weight:700;text-decoration:none;padding:11px 20px;border-radius:8px;display:inline-block">${cta.label}</a></p>` : ""}
    <p style="font-size:12px;color:#66707F;border-top:1px solid #1D2534;padding-top:16px;margin-top:28px">
      Rhestra · Commitment-native finance<br/>
      <a href="${SITE}" style="color:#6DE3FF">${SITE}</a> · Contact: ${config.contactEmail}
    </p>
  </div>
</body></html>`;
}

function textVersion(title: string, lines: string[]): string {
  return `RHESTRA — Commitment-native finance\n\n${title}\n\n${lines.join("\n")}\n\n${SITE}\nContact: ${config.contactEmail}`;
}

function safeOrgEmails(orgId: string): string[] {
  try {
    return accountEmailsForOrg(orgId);
  } catch {
    return [];
  }
}

export interface CommitmentEmailContext {
  id: string;
  title: string;
  orgId: string;
  orgName?: string;
  counterpartyOrgId?: string;
  txHash?: string;
  amountAda?: string;
}

/** Notify workspace members (+ counterparty workspace + owner copy). */
export function commitmentEventEmail(
  kind: "published" | "funded" | "settled",
  c: CommitmentEmailContext,
  deps: EmailDeps = {},
): Promise<SendEmailResult> {
  const verbs = {
    published: "was published on-chain",
    funded: "was fully funded on-chain",
    settled: "has settled on-chain",
  } as const;
  const title = `Commitment ${kind} — ${c.id}`;
  const lines = [
    `“${c.title}” (${c.id}) ${verbs[kind]}.`,
    ...(c.amountAda ? [`Amount: ${c.amountAda} ADA`] : []),
    ...(c.txHash ? [`Transaction: ${c.txHash}`] : []),
  ];
  const recipients = new Set<string>([
    ...safeOrgEmails(c.orgId),
    ...(c.counterpartyOrgId ? safeOrgEmails(c.counterpartyOrgId) : []),
    config.contactEmail,
  ]);
  return sendEmail(
    {
      to: [...recipients],
      subject: `Rhestra ${title}`,
      html: layout(title, lines.map((l) => `<p style="margin:0 0 8px">${l}</p>`).join(""), {
        label: "Open console",
        url: `${SITE}/console`,
      }),
      text: textVersion(title, lines),
    },
    deps,
  );
}

export function welcomeEmail(
  email: string,
  orgId: string,
  orgName?: string,
  deps: EmailDeps & { cc?: string[] } = {},
): Promise<SendEmailResult> {
  const title = "Welcome to Rhestra";
  const lines = [
    `Your ${orgName ?? orgId} workspace is ready.`,
    "Commitments, funding reservations, and settlements are enforced by the on-chain validator — publish your first commitment to see it live on preprod.",
  ];
  return sendEmail(
    {
      to: email,
      ...(deps.cc?.length ? { cc: deps.cc } : {}),
      subject: "Welcome to Rhestra — your workspace is ready",
      html: layout(title, lines.map((l) => `<p style="margin:0 0 8px">${l}</p>`).join(""), { label: "Open console", url: `${SITE}/console` }),
      text: textVersion(title, lines),
    },
    deps,
  );
}

/** Sign-in security notice to the account owner. */
export function signInNoticeEmail(
  email: string,
  ctx: { workspace?: string; ip?: string; at?: Date },
  deps: EmailDeps = {},
): Promise<SendEmailResult> {
  const title = "New sign-in to your Rhestra account";
  const lines = [
    `A session was opened for ${email}${ctx.workspace ? ` in ${ctx.workspace}` : ""}.`,
    `Time: ${(ctx.at ?? new Date()).toUTCString()}`,
    ...(ctx.ip ? [`IP address: ${ctx.ip}`] : []),
    "If this was not you, change your password immediately and contact the workspace owner.",
  ];
  return sendEmail(
    {
      to: email,
      subject: "Rhestra — new sign-in to your account",
      html: layout(title, lines.map((l) => `<p style="margin:0 0 8px">${l}</p>`).join("")),
      text: textVersion(title, lines),
    },
    deps,
  );
}

export function invoicePaidEmail(
  invoice: { orgId: string; orgName: string; planId: string; amountMinor: number; currency: string; reference: string },
  deps: EmailDeps = {},
): Promise<SendEmailResult> {
  const title = "Subscription payment confirmed";
  const amount = `${(invoice.amountMinor / 100).toFixed(2)} ${invoice.currency}`;
  const lines = [
    `${invoice.orgName} — your ${invoice.planId} plan payment of ${amount} is confirmed.`,
    `Reference: ${invoice.reference}`,
    "Your subscription is active for the next 30 days.",
  ];
  const orgEmails = safeOrgEmails(invoice.orgId);
  // Receipt goes to the paying workspace; the owner copy only when the
  // workspace has no account emails (otherwise it is a duplicate).
  const recipients = new Set<string>(
    orgEmails.length ? orgEmails : [config.contactEmail]
  );
  return sendEmail(
    {
      to: [...recipients],
      subject: `Rhestra — payment confirmed (${invoice.planId})`,
      html: layout(title, lines.map((l) => `<p style="margin:0 0 8px">${l}</p>`).join(""), { label: "View billing", url: `${SITE}/console/billing` }),
      text: textVersion(title, lines),
    },
    deps,
  );
}
