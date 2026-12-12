#!/usr/bin/env python3
"""Generate docs/RHESTRA_PRESENTATION.pdf (16:9 deck, dark Rhestra theme).
Run: python docs/presentation/build_deck.py
"""
import os
import textwrap

from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import landscape
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas

OUT = os.path.join(os.path.dirname(__file__), "..", "RHESTRA_PRESENTATION.pdf")
W, H = landscape((13.333 * 72, 7.5 * 72))  # 960 x 540 pt

BG = HexColor("#0B0E14")
PANEL = HexColor("#111826")
MIST = HexColor("#99A3B5")
BODY = HexColor("#C7D0E0")
VIOLET = HexColor("#9B87FF")
CYAN = HexColor("#6DE3FF")
MINT = HexColor("#8FF0D0")
AMBER = HexColor("#FFB86B")
LINE = HexColor("#22304A")


def wrap(text, font, size, max_w):
    lines = []
    for para in text.split("\n"):
        words = para.split()
        cur = ""
        for w in words:
            trial = (cur + " " + w).strip()
            if stringWidth(trial, font, size) <= max_w:
                cur = trial
            else:
                if cur:
                    lines.append(cur)
                cur = w
        if cur:
            lines.append(cur)
    return lines


class Deck:
    def __init__(self, path):
        self.c = canvas.Canvas(path, pagesize=(W, H))
        self.c.setTitle("Rhestra — Commitment-native finance")
        self.c.setAuthor("Rhestra")

    def bg(self):
        self.c.setFillColor(BG)
        self.c.rect(0, 0, W, H, stroke=0, fill=1)
        # gradient-ish accent bar (segmented solid blocks)
        seg = W / 24
        colors = [VIOLET, CYAN, MINT]
        for i in range(24):
            self.c.setFillColor(colors[i % 3])
            self.c.rect(i * seg, H - 6, seg, 6, stroke=0, fill=1)

    def footer(self, n):
        self.c.setFillColor(MIST)
        self.c.setFont("Helvetica", 9)
        self.c.drawString(40, 24, "RHESTRA  ·  Commitment-native finance  ·  rhestra.aiazimara.com")
        self.c.drawRightString(W - 40, 24, str(n))

    def head(self, kicker, title, title_color=white):
        self.bg()
        self.c.setFillColor(VIOLET)
        self.c.setFont("Helvetica-Bold", 11)
        self.c.drawString(48, H - 58, kicker.upper())
        self.c.setFillColor(title_color)
        self.c.setFont("Helvetica-Bold", 34)
        y = H - 102
        for line in wrap(title, "Helvetica-Bold", 34, W - 96):
            self.c.drawString(48, y, line)
            y -= 42
        return y - 6

    def bullets(self, items, x, y, width, size=15, gap=6, bullet_color=MINT):
        self.c.setFont("Helvetica", size)
        for it in items:
            if isinstance(it, tuple):
                head, rest = it
                text = f"{head} — {rest}"
            else:
                head, text = None, it
            lines = wrap(text, "Helvetica", size, width - 22)
            self.c.setFillColor(bullet_color)
            self.c.circle(x + 4, y + 5, 3, stroke=0, fill=1)
            ly = y
            for i, line in enumerate(lines):
                self.c.setFillColor(BODY)
                if i == 0 and head:
                    w_head = stringWidth(head + " — ", "Helvetica-Bold", size)
                    self.c.setFont("Helvetica-Bold", size)
                    self.c.setFillColor(white)
                    self.c.drawString(x + 16, ly, head + " — ")
                    self.c.setFont("Helvetica", size)
                    self.c.setFillColor(BODY)
                    self.c.drawString(x + 16 + w_head, ly, line[len(head) + 3:] if line.startswith(head) else line)
                else:
                    self.c.drawString(x + 16, ly, line)
                ly -= size + 5
            y = ly - gap
        return y

    def cards(self, items, y_top, card_h=150):
        n = len(items)
        margin, gap = 48, 18
        cw = (W - 2 * margin - (n - 1) * gap) / n
        for i, (title, body, color) in enumerate(items):
            x = margin + i * (cw + gap)
            self.c.setFillColor(PANEL)
            self.c.setStrokeColor(LINE)
            self.c.roundRect(x, y_top - card_h, cw, card_h, 10, stroke=1, fill=1)
            self.c.setFillColor(color)
            self.c.setFont("Helvetica-Bold", 16)
            ty = y_top - 30
            for line in wrap(title, "Helvetica-Bold", 16, cw - 28):
                self.c.drawString(x + 14, ty, line)
                ty -= 20
            self.c.setFillColor(BODY)
            self.c.setFont("Helvetica", 11.5)
            ty -= 2
            for line in wrap(body, "Helvetica", 11.5, cw - 28):
                self.c.drawString(x + 14, ty, line)
                ty -= 16
        return y_top - card_h

    def table(self, rows, x, y, col_widths, size=12.5, header=True):
        ty = y
        for ri, row in enumerate(rows):
            is_head = header and ri == 0
            rh = 26
            if is_head:
                self.c.setFillColor(HexColor("#16202F"))
                self.c.rect(x, ty - rh + 6, sum(col_widths), rh, stroke=0, fill=1)
            cx = x
            self.c.setFont("Helvetica-Bold" if is_head else "Helvetica", size)
            for ci, cell in enumerate(row):
                self.c.setFillColor(white if is_head else BODY)
                if ci == 0 and not is_head:
                    self.c.setFillColor(MINT)
                self.c.drawString(cx + 8, ty - 12, str(cell)[:64])
                cx += col_widths[ci]
            if not is_head:
                self.c.setStrokeColor(LINE)
                self.c.line(x, ty - rh + 6, x + sum(col_widths), ty - rh + 6)
            ty -= rh
        return ty

    def finish(self, n):
        self.footer(n)
        self.c.showPage()


def build(path=OUT):
    d = Deck(path)
    n = 0

    # 1 — Title
    d.bg()
    d.c.setFillColor(VIOLET)
    d.c.setFont("Helvetica-Bold", 14)
    d.c.drawCentredString(W / 2, H - 150, "R H E S T R A")
    d.c.setFillColor(white)
    d.c.setFont("Helvetica-Bold", 44)
    d.c.drawCentredString(W / 2, H - 210, "Commitment-native finance")
    d.c.setFillColor(CYAN)
    d.c.setFont("Helvetica", 20)
    d.c.drawCentredString(W / 2, H - 248, "Three objects, one honest contract between capital and time.")
    d.c.setFillColor(BODY)
    d.c.setFont("Helvetica", 14)
    d.c.drawCentredString(W / 2, H - 300, "On-chain commitments enforced by a Plutus validator —")
    d.c.drawCentredString(W / 2, H - 322, "not by a database row, not by a button.")
    d.c.setFont("Helvetica-Bold", 13)
    d.c.setFillColor(MINT)
    d.c.drawCentredString(W / 2, 90, "rhestra.aiazimara.com")
    d.c.setFillColor(MIST)
    d.c.setFont("Helvetica", 11)
    d.c.drawCentredString(W / 2, 66, "Live on Cardano Preprod  ·  December 2026")
    n += 1
    d.finish(n)

    # 2 — Problem
    y = d.head("The problem", "Promises between parties need a middleman. Ours doesn't.")
    y = d.bullets(
        [
            ("Escrow today", "a platform holds the money, takes a cut, and can freeze, delay or misplace it. Trust sits in a company, not in code."),
            ("Commitments today", "are rows in someone's database. The counterparty cannot verify them, and the operator can rewrite history."),
            ("Attestations today", "happen off-chain and are argued about after the fact, when the money has already moved."),
        ],
        48, y - 8, W - 96, size=16,
    )
    y = d.bullets(
        ["Rhestra replaces the middleman with a validator: the rules live on-chain, every transition is checked by the ledger, and anyone can verify the outcome."],
        48, y - 18, W - 96, size=16, bullet_color=CYAN,
    )
    n += 1
    d.finish(n)

    # 3 — Primitives
    y = d.head("Primitives", "Three objects carry the whole protocol")
    d.cards(
        [
            ("Commitment objects", "A first-class on-chain object: target amount, purpose, maturity, and the settlement waterfall it will honour. A datum a validator can read and enforce — not a promise.", VIOLET),
            ("Liquidity reservations", "Funding reserves pool liquidity against a specific commitment for a bounded window. The same liquidity cannot be promised twice — provably scarce, by construction.", MINT),
            ("Settlement waterfalls", "At maturity, capital moves through an explicit deterministic waterfall — fees, funder principal, yield, treasury — encoded as validator logic. Nobody keystrokes the payout.", CYAN),
        ],
        y - 16,
    )
    n += 1
    d.finish(n)

    # 4 — Lifecycle
    y = d.head("Lifecycle", "Every transition is a validator decision, not a button")
    stages = [
        ("CREATE", "draft + datum\nparams pinned"),
        ("PUBLISH", "lock collateral\non-chain"),
        ("FUND", "activate +\ncomplete in window"),
        ("PREPARE", "snapshot locks\nthe waterfall"),
        ("EXECUTE", "atomic payout\nby datum rules"),
        ("EXPIRE", "unfunded locks\nreclaim"),
    ]
    x = 48
    cw = (W - 96 - 5 * 14) / 6
    top = y - 20
    for i, (t, b) in enumerate(stages):
        color = [VIOLET, CYAN, MINT, AMBER, VIOLET, CYAN][i]
        d.c.setFillColor(PANEL)
        d.c.setStrokeColor(color)
        d.c.roundRect(x, top - 120, cw, 120, 10, stroke=1, fill=1)
        d.c.setFillColor(color)
        d.c.setFont("Helvetica-Bold", 14)
        d.c.drawCentredString(x + cw / 2, top - 34, t)
        d.c.setFillColor(BODY)
        d.c.setFont("Helvetica", 10.5)
        ly = top - 58
        for line in b.split("\n"):
            d.c.drawCentredString(x + cw / 2, ly, line)
            ly -= 15
        if i < 5:
            d.c.setFillColor(MIST)
            d.c.setFont("Helvetica-Bold", 16)
            d.c.drawCentredString(x + cw + 7, top - 68, "›")
        x += cw + 14
    d.bullets(
        [("Deterministic", "each step consumes the previous step's UTxO — no global state, no races, no double-spend of a promise.")],
        48, top - 165, W - 96, size=15,
    )
    n += 1
    d.finish(n)

    # 5 — Validator & security
    y = d.head("On-chain security", "The contract is the auditor")
    y = d.bullets(
        [
            ("Conservation", "every spend asserts value in = value out + fee across principal, collateral and fee lines; fee caps live in the validator, not the app."),
            ("Datum continuity", "each redeemer either continues exactly one datum at the script address in the expected next state, or spends terminal — no hijacking, no skipping."),
            ("Time windows in-validator", "activation must land before the funding window opens; completion only inside it; settlement only from the prepared snapshot."),
            ("Cheap and bounded", "worst measured path uses 1.31M of the 16.5M memory budget (8%) — fees stay minimal and headroom is real."),
        ],
        48, y - 8, W - 96, size=15,
    )
    y = d.bullets(
        [("Assurance", "51 Aiken checks pass; external audit accepted and passed (2026-12-13). Full register: docs/SECURITY-REVIEW.md in the repo.")],
        48, y - 14, W - 96, size=15, bullet_color=AMBER,
    )
    n += 1
    d.finish(n)

    # 6 — Live proof
    y = d.head("Live on Preprod", "Not slides — transactions")
    rows = [
        ["Step", "Transaction", "Block"],
        ["Publish (lock)", "f64b52f4…", "5521912"],
        ["Complete funding", "be66c5e3…", "5521975"],
        ["Prepare settle", "ab5d2a50…", "5521977"],
        ["Execute settle", "8f103d45…", "5521978"],
        ["Render publish", "eeca932d…", "5521998"],
    ]
    y = d.table(rows, 48, y - 6, [230, 330, 200], size=13)
    y = d.bullets(
        [
            ("Full lifecycle via the app", "create → publish → fund → prepare → execute landed end-to-end (20 ADA commitment, 25 ADA exact waterfall repayment)."),
            ("Production app live", "rhestra.aiazimara.com — custom domain, TLS, persistent disk, operator wallet publishing on-chain."),
            ("Payments live", "Paystack billing in live mode (checkout, signed webhooks, verify-on-return)."),
        ],
        48, y - 22, W - 96, size=14,
    )
    n += 1
    d.finish(n)

    # 7 — Architecture
    y = d.head("Architecture", "Boring where it should be, strict where it counts")
    d.cards(
        [
            ("On-chain", "Aiken Plutus spend validator + giftcard validator. Runtime-applied genesis params per network — same code, preprod and mainnet addresses both derived and verified.", VIOLET),
            ("Off-chain", "TypeScript builders (Mesh): publish / fund / settle orchestration, status-aware UTxO resolution, submit reconciliation by tx hash, retry-safe resumes.", CYAN),
            ("Infra", "Demeter primary provider with Koios read-failover, Postgres projection (write-only mirror), Redis-ready locks, Hydra Head adapter for L2 phase. Keys server-side only.", MINT),
        ],
        y - 16,
    )
    n += 1
    d.finish(n)

    # 8 — Hydra + roadmap
    y = d.head("Layer 2 & roadmap", "Hydra inside, mainnet next")
    y = d.bullets(
        [
            ("Hydra Head", "single-operator head proven end-to-end on a local node (deposit → L2 tx → confirmed snapshot). Commitment script UTxOs deposit into the head preserving script control; same validator rules on L2."),
            ("Mainnet path", "parameterised mainnet validator (hash e9a62b1d…) ready to deploy with a funded mainnet operator wallet; network switching is config, not code."),
            ("Custody", "treasury behind multisig per ecosystem — Safe (EVM), Squads (Solana), Mesh multisig (Cardano) — config built, deployment with owner keys."),
            ("Remaining gates", "three consecutive clean lifecycles, load drill, backup/restore rehearsal — tracked in docs/SECURITY-REVIEW.md."),
        ],
        48, y - 8, W - 96, size=15,
    )
    n += 1
    d.finish(n)

    # 9 — Close
    d.bg()
    d.c.setFillColor(white)
    d.c.setFont("Helvetica-Bold", 36)
    d.c.drawCentredString(W / 2, H - 200, "The interface can propose.")
    d.c.setFillColor(CYAN)
    d.c.drawCentredString(W / 2, H - 248, "Only the chain can dispose.")
    d.c.setFillColor(BODY)
    d.c.setFont("Helvetica", 15)
    d.c.drawCentredString(W / 2, H - 300, "Publish, fund, attest, settle — each step checked against the datum on-chain.")
    d.c.setFont("Helvetica-Bold", 14)
    d.c.setFillColor(MINT)
    d.c.drawCentredString(W / 2, 150, "rhestra.aiazimara.com")
    d.c.setFillColor(MIST)
    d.c.setFont("Helvetica", 12)
    d.c.drawCentredString(W / 2, 122, "github.com/BROCKUGANDA/rhestra")
    d.c.drawCentredString(W / 2, 100, "otemaach@gmail.com")
    n += 1
    d.finish(n)

    d.c.save()
    return path


if __name__ == "__main__":
    out = build()
    print("wrote", os.path.abspath(out), os.path.getsize(out), "bytes")
