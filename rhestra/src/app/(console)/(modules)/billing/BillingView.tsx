"use client";

import React, { useCallback, useState } from "react";
import { ModuleFrame } from "@/components/ModuleFrame";
import {
  Badge,
  Button,
  DataTable,
  Field,
  Input,
  KV,
} from "@/components/primitives/ui";
import { Modal } from "@/components/primitives/overlays";
import { Panel, PageHeader, SectionHeading, Stat } from "@/components/primitives/ui";
import { ProtocolGlyph } from "@/components/glyphs/ProtocolGlyph";
import { useAppState } from "@/lib/client/store";
import { formatDateTime } from "@/lib/protocol/format";
import type { Invoice, Subscription } from "@/lib/protocol/types";

interface Plan {
  id: string;
  name: string;
  amountMinor: number;
  currency: string;
  interval: string;
  checkout: boolean;
  features: string[];
}

interface ProviderInfo {
  name: string;
  mode: "live" | "test" | "sandbox" | "unconfigured";
  supportsWebhook: boolean;
  liveKeysConfigured: boolean;
}

function money(amountMinor: number, currency: string): string {
  if (amountMinor === 0) return "Free";
  return `${currency} ${(amountMinor / 100).toFixed(amountMinor % 100 === 0 ? 0 : 2)}`;
}

export function BillingView() {
  const { session, refresh, pushToast, can } = useAppState();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [provider, setProvider] = useState<ProviderInfo | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [checkoutPlan, setCheckoutPlan] = useState<Plan | null>(null);
  const [email, setEmail] = useState(session?.email ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/billing", { cache: "no-store" });
    const data = await res.json();
    setPlans(data.plans);
    setProvider(data.provider);
    setSubscription(data.subscription);
    setInvoices(data.invoices ?? []);
    setLoaded(true);
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  // Return from a live Paystack checkout: provider appends ?reference=…
  // to the callback URL. Verify server-side (settles the invoice) instead
  // of trusting the redirect, then clean the URL.
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reference = params.get("reference") ?? params.get("trxref");
    if (!reference) return;
    void (async () => {
      try {
        const res = await fetch("/api/billing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "verify", reference }),
        });
        const data = (await res.json().catch(() => null)) as
          | { ok?: boolean; invoice?: { status?: string }; status?: string; message?: string }
          | null;
        if (res.ok && data?.invoice?.status === "paid") {
          pushToast({ title: "Payment confirmed", detail: `Reference ${reference}`, tone: "success" });
        } else if (res.ok) {
          pushToast({ title: "Payment not settled yet", detail: `Reference ${reference} · status ${data?.status ?? data?.invoice?.status ?? "unknown"}`, tone: "info" });
        } else {
          pushToast({ title: "Payment verification failed", detail: data?.message ?? reference, tone: "error" });
        }
      } catch {
        pushToast({ title: "Payment verification failed", detail: reference, tone: "error" });
      } finally {
        window.history.replaceState(null, "", window.location.pathname);
        void load();
      }
    })();
  }, [load, pushToast]);

  const checkout = useCallback(
    async (planId: string) => {
      setBusy(planId);
      try {
        const res = await fetch("/api/billing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "checkout", planId, email }),
        });
        const data = await res.json();
        if (!res.ok) {
          pushToast({ title: "Checkout failed", detail: data.message, tone: "error" });
          return;
        }
        if (data.initiation?.authorizationUrl) {
          pushToast({
            title: "Checkout opened with the payment provider",
            detail: `Reference ${data.initiation.reference}`,
            tone: "info",
          });
          window.open(data.initiation.authorizationUrl, "_blank", "noopener");
        } else {
          pushToast({
            title: data.initiation?.note ?? "Sandbox checkout initiated",
            detail: `Reference ${data.invoice.reference} · complete the payment below`,
            tone: "info",
          });
        }
        await load();
        setCheckoutPlan(null);
      } finally {
        setBusy(null);
      }
    },
    [email, pushToast, load]
  );

  const sandboxPay = useCallback(
    async (reference: string) => {
      setBusy(reference);
      try {
        const res = await fetch("/api/billing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "sandbox_pay", reference }),
        });
        const data = await res.json();
        if (!res.ok) {
          pushToast({ title: "Payment could not complete", detail: data.message, tone: "error" });
          return;
        }
        pushToast({
          title: data.alreadyPaid ? "Invoice already settled" : "Payment settled - subscription active",
          detail: reference,
          tone: "success",
        });
        await load();
        await refresh();
      } finally {
        setBusy(null);
      }
    },
    [pushToast, load, refresh]
  );

  const cancel = useCallback(async () => {
    setBusy("cancel");
    try {
      const res = await fetch("/api/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      const data = await res.json();
      pushToast({
        title: data.ok ? "Subscription canceled" : "Cancel failed",
        detail: data.message,
        tone: data.ok ? "attention" : "error",
      });
      await load();
    } finally {
      setBusy(null);
    }
  }, [pushToast, load]);

  const checkoutAllowed = can("billing_checkout");

  return (
    <div>
      <PageHeader
        glyph={<ProtocolGlyph name="treasury" size={22} />}
        module="Billing & Plans"
        title="Fund the workspaces, not the speculation"
        lede="Protocol revenue is usage-based; subscriptions fund treasury workspaces, risk intelligence and developer tooling. Fiat checkout runs through the payment provider seam - Paystack where keys are configured, a disclosed sandbox ledger otherwise."
      />

      {!provider?.liveKeysConfigured ? (
        <div className="mb-5 rounded-card border border-ion/30 bg-ion/5 px-4 py-3 text-xs leading-relaxed text-mist">
          <span className="font-medium text-porcelain">Sandbox payment provider active.</span>{" "}
          No Paystack keys are configured, so checkout completes locally against the invoice
          ledger. Configure <span className="num">PAYSTACK_SECRET_KEY</span> to route real hosted
          checkouts with HMAC-SHA512-verified webhooks.
        </div>
      ) : null}

      {!checkoutAllowed && session ? (
        <div className="mb-5 rounded-card border border-solar/35 bg-solar/5 px-4 py-3 text-xs leading-relaxed text-mist">
          Your current role (<span className="text-porcelain">{session.role}</span>) cannot start a
          checkout. Switch to an organization member identity from the top bar.
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {provider && (plans ?? []).map((p) => {
          const current = subscription?.planId === p.id && subscription.status === "active";
          return (
            <Panel key={p.id} className={`flex flex-col gap-3 ${current ? "border-violet-singularity/40" : ""}`}>
              <div className="flex items-center justify-between">
                <h3 className="font-display text-[15px] font-semibold text-porcelain">{p.name}</h3>
                {current ? <Badge tone="violet">Current</Badge> : null}
              </div>
              <div className="num text-[20px] text-porcelain">
                {money(p.amountMinor, p.currency)}
                {p.amountMinor > 0 ? <span className="text-xs text-mist"> / {p.interval}</span> : null}
              </div>
              <ul className="flex-1 space-y-1.5 text-xs leading-relaxed text-mist">
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-violet-singularity" />
                    {f}
                  </li>
                ))}
              </ul>
              {p.checkout ? (
                <Button
                  variant={current ? "secondary" : "primary"}
                  size="sm"
                  disabled={!checkoutAllowed}
                  loading={busy === p.id}
                  title={checkoutAllowed ? undefined : "Requires an organization member identity"}
                  onClick={() => setCheckoutPlan(p)}
                >
                  {current ? "Renew" : "Subscribe"}
                </Button>
              ) : (
                <div className="text-2xs text-mist">
                  {p.id === "institutional" ? "Negotiated pricing - contact the protocol team." : "Always free."}
                </div>
              )}
            </Panel>
          );
        })}
        {!loaded ? <div className="skeleton h-56 rounded-card" /> : null}
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-[1fr_1.4fr]">
        <Panel>
          <SectionHeading title="Current subscription" note="Billed per organization workspace." />
          {subscription ? (
            <>
              <KV k="Plan" v={subscription.planId} mono={false} />
              <KV k="Status" v={subscription.status} mono={false} />
              <KV k="Started" v={formatDateTime(subscription.startedAt)} />
              <KV k="Renews" v={formatDateTime(subscription.renewsAt)} />
              <div className="mt-4">
                <Button size="sm" variant="danger" loading={busy === "cancel"} onClick={() => void cancel()} disabled={!checkoutAllowed}>
                  Cancel subscription
                </Button>
              </div>
            </>
          ) : (
            <p className="text-xs leading-relaxed text-mist">
              No subscription for this workspace yet - the Community tier applies: public markets,
              basic analytics, read-only registries.
            </p>
          )}
          {provider ? (
            <div className="mt-4 border-t border-hairline pt-3">
              <KV k="Payment provider" v={`${provider.name} [${provider.mode}]`} mono={false} />
              <KV k="Webhook verification" v={provider.supportsWebhook ? "HMAC-SHA512 enforced" : "not applicable (sandbox)"} mono={false} />
            </div>
          ) : null}
        </Panel>

        <Panel>
          <SectionHeading title="Invoice history" note="Every checkout produces an invoice with an idempotent reference." />
          <DataTable<Invoice>
            columns={[
              { key: "id", header: "Invoice", render: (i) => <span className="num text-xs">{i.id}</span> },
              { key: "planId", header: "Plan", render: (i) => <span className="capitalize text-porcelain">{i.planId}</span> },
              { key: "amount", header: "Amount", align: "right", render: (i) => <span className="num">{money(i.amountMinor, i.currency)}</span> },
              { key: "status", header: "Status", align: "right", render: (i) => (
                <Badge tone={i.status === "paid" ? "glacier" : i.status === "pending" ? "solar" : "ember"}>{i.status}</Badge>
              ) },
              { key: "provider", header: "Provider", render: (i) => <span className="text-xs text-mist">{i.provider} [{i.providerMode}]</span> },
              { key: "createdAt", header: "Created", align: "right", render: (i) => <span className="num text-xs text-mist">{formatDateTime(i.createdAt)}</span> },
              {
                key: "actions",
                header: "",
                align: "right",
                render: (i) =>
                  i.status === "pending" && provider?.mode === "sandbox" ? (
                    <Button size="sm" variant="success" loading={busy === i.reference} onClick={() => void sandboxPay(i.reference)}>
                      Complete payment
                    </Button>
                  ) : null,
              },
            ]}
            rows={invoices}
            rowKey={(i) => i.id}
            empty={<p className="py-6 text-center text-xs text-mist">No invoices yet for this workspace.</p>}
          />
        </Panel>
      </div>

      <Modal open={checkoutPlan !== null} onClose={() => setCheckoutPlan(null)} title={`Subscribe - ${checkoutPlan?.name ?? ""}`}>
        {checkoutPlan ? (
          <div className="space-y-4">
            <KV k="Plan" v={checkoutPlan.name} mono={false} />
            <KV k="Amount" v={`${money(checkoutPlan.amountMinor, checkoutPlan.currency)} / ${checkoutPlan.interval}`} />
            <KV k="Provider" v={provider ? `${provider.name} [${provider.mode}]` : "…"} mono={false} />
            <Field label="Billing email" hint="Used by the payment provider for the receipt. Stored with the invoice reference only.">
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="treasury@yourorg.example"
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setCheckoutPlan(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={!email.includes("@")}
                loading={busy === checkoutPlan.id}
                onClick={() => void checkout(checkoutPlan.id)}
              >
                Start checkout
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
