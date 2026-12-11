"""Pitch deck PDF: self-contained HTML (base64 fonts/imgs) printed via Chromium."""
import base64
from pathlib import Path
from playwright.sync_api import sync_playwright

PUB=Path(r"C:\RHESTRA\rhestra\public"); NM=Path(r"C:\RHESTRA\rhestra\node_modules")
def b64(p): return base64.b64encode(Path(p).read_bytes()).decode()
def fontface(fam,fn,wt):
    return f"@font-face{{font-family:'{fam}';font-weight:{wt};src:url(data:font/woff2;base64,{b64(fn)}) format('woff2');}}"
FONTS="".join([
 fontface("Sora",NM/"@fontsource/sora/files/sora-latin-700-normal.woff2",700),
 fontface("Sora",NM/"@fontsource/sora/files/sora-latin-600-normal.woff2",600),
 fontface("Inter",NM/"@fontsource/inter/files/inter-latin-400-normal.woff2",400),
 fontface("Inter",NM/"@fontsource/inter/files/inter-latin-600-normal.woff2",600),
 fontface("PlexMono",NM/"@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2",400),
 fontface("PlexMono",NM/"@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff2",600),
])
def img(p): return "data:image/png;base64,"+b64(p)
LOGO=img(PUB/"assets/lockup-violet-on-obsidian.png")
SHOT={n.name:img(n) for n in (PUB/"screenshots").glob("*.png")}
CSS=f"""
{FONTS}
*{{margin:0;padding:0;box-sizing:border-box}}
@page{{size:297mm 167mm;margin:0}}
body{{background:#080B13;color:#E8EAF2;font-family:Inter,system-ui,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
.slide{{width:297mm;height:167mm;page-break-after:always;position:relative;padding:14mm 16mm;overflow:hidden;background:radial-gradient(900px 500px at 85% -10%,rgba(155,135,255,.20),transparent 60%),radial-gradient(700px 420px at -10% 110%,rgba(109,227,255,.10),transparent 60%),#080B13}}
.k{{font-family:PlexMono,monospace;font-size:10pt;letter-spacing:.22em;color:#9B87FF;text-transform:uppercase}}
h1{{font-family:Sora,sans-serif;font-size:44pt;line-height:1.04}}
h2{{font-family:Sora,sans-serif;font-size:30pt;line-height:1.12;margin:4mm 0 5mm}}
p,li{{font-size:13.5pt;line-height:1.5;color:#C6CCDB}}
ul{{margin-left:6mm}} li{{margin-bottom:2.2mm}}
b,strong{{color:#E8EAF2}} .v{{color:#9B87FF}} .i{{color:#6DE3FF}} .g{{color:#8FF0D0}} .a{{color:#FFB86B}}
.mono{{font-family:PlexMono,monospace;font-size:11pt}}
.card{{background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.10);border-radius:4mm;padding:5mm 6mm}}
.grid2{{display:grid;grid-template-columns:1fr 1fr;gap:6mm}} .grid3{{display:grid;grid-template-columns:1fr 1fr 1fr;gap:5mm}}
table{{width:100%;border-collapse:collapse;font-size:11.5pt}}
th,td{{text-align:left;padding:2.2mm 3mm;border-bottom:1px solid rgba(255,255,255,.12)}}
th{{color:#9B87FF;font-family:PlexMono,monospace;font-size:9.5pt;letter-spacing:.12em}}
img.shot{{width:100%;border-radius:3mm;border:1px solid rgba(255,255,255,.14)}}
.foot{{position:absolute;left:16mm;right:16mm;bottom:8mm;display:flex;justify-content:space-between;font-family:PlexMono,monospace;font-size:9pt;color:#99A3B5}}
.small{{font-size:11pt;color:#99A3B5}} .big{{font-family:Sora,sans-serif;font-size:22pt;color:#E8EAF2}}
.flow{{display:flex;gap:3mm;align-items:stretch;margin-top:6mm}}
.step{{flex:1;background:rgba(155,135,255,.10);border:1px solid rgba(155,135,255,.35);border-radius:3mm;padding:4mm;text-align:center;font-family:Sora,sans-serif;font-size:12pt}}
.arr{{align-self:center;color:#9B87FF;font-size:16pt}}
"""
def foot(n): return f'<div class="foot"><span>RHESTRA · Cardano commitment protocol</span><span>{n} / 12</span></div>'
def S(n,body): return f'<section class="slide">{body}{foot(n)}</section>'

slides=[]
slides.append(f'''<section class="slide" style="display:flex;flex-direction:column;justify-content:center">
<img src="{LOGO}" style="width:120mm;margin-bottom:8mm">
<h1>Capital has a destination.<br><span class="v">Liquidity has a purpose.</span></h1>
<p style="margin-top:6mm;max-width:150mm">A commitment-native finance protocol on Cardano: time-bound, collateralised obligations that are funded under explicit terms and settled through deterministic, validator-enforced waterfalls.</p>
<p class="mono" style="margin-top:8mm">Reference scripts LIVE on Cardano preprod · 11 Dec 2026<br>rhestra.aiazimara.com · Apache-2.0 · Unaudited — no audit claimed</p>{foot(1)}</section>''')

slides.append(S(2,f'''<div class="k">The problem</div><h2>Money moves. <span class="v">Obligations</span> are still held together with trust and spreadsheets.</h2>
<div class="grid3">
<div class="card"><div class="big">Opaque terms</div><p>Trade, supplier and treasury obligations live in PDFs and inboxes. Funders cannot inspect the actual repayment waterfall before they commit.</p></div>
<div class="card"><div class="big">Manual settlement</div><p>Repayment order, fees and shortfalls are negotiated after the fact — disputes are resolved by relationships, not rules.</p></div>
<div class="card"><div class="big">Lost audit trail</div><p>Evidence, funding and settlement sit in disconnected systems. Nobody can replay <i>why</i> a payment was made.</p></div></div>
<p style="margin-top:6mm">DeFi lending pools finance <b>anonymous borrows</b>. The real economy runs on <b>specific commitments</b> — this supplier, this milestone, this date. That mismatch is the gap Rhestra fills.</p>'''))

slides.append(S(3,f'''<div class="k">The primitive</div><h2>A commitment is an obligation the protocol can <span class="g">enforce</span></h2>
<div class="flow"><div class="step">Draft</div><div class="arr">→</div><div class="step">Published</div><div class="arr">→</div><div class="step">Funded</div><div class="arr">→</div><div class="step">Preparing</div><div class="arr">→</div><div class="step" style="background:rgba(143,240,208,.14);border-color:#8FF0D0">Settled</div></div>
<p class="small" style="margin-top:3mm">Branches at every stage: expire · dispute · recovery · refund. Ten-state lifecycle, enforced by the Aiken validator — not by the UI.</p>
<div class="grid2" style="margin-top:5mm">
<div class="card"><p><b class="i">Explicit terms in the datum.</b> Amounts, collateral ratio, fees (origination / settlement bps), maturity and funding window are parameters of the on-chain commitment, visible before funding.</p></div>
<div class="card"><p><b class="i">Evidence before money.</b> Document hashes are published and anchored before funding opens. Funders verify <i>what</i> they are funding, not just a yield number.</p></div></div>'''))

slides.append(S(4,f'''<div class="k">Differentiation</div><h2>Commitment-native, not pool-native</h2>
<table><tr><th></th><th>GENERIC LENDING POOLS</th><th>RHESTRA COMMITMENTS</th></tr>
<tr><td><b>What is funded</b></td><td>An anonymous position</td><td>A named, evidenced obligation with terms</td></tr>
<tr><td><b>Repayment order</b></td><td>Pool accounting, opaque priority</td><td>Deterministic waterfall, simulated before signing</td></tr>
<tr><td><b>Collateral</b></td><td>Per-borrower</td><td>Locked per commitment; shortfall = recovery path</td></tr>
<tr><td><b>Dependencies</b></td><td>None</td><td>Graph-linked obligations can block settlement</td></tr>
<tr><td><b>Failure handling</b></td><td>Liquidation cascade</td><td>Expire / dispute / recovery / pro-rata refund states</td></tr></table>
<p style="margin-top:5mm">Honest boundary: Rhestra today is <b>preprod, simulated-production-labelled, and unaudited</b>. The differentiation is architectural — and it is deployed and exercised, not just described.</p>'''))

slides.append(S(5,f'''<div class="k">Architecture</div><h2>Three wired-together layers, one lifecycle</h2>
<div class="grid3">
<div class="card"><div class="big">On-chain</div><p class="mono">Aiken · Plutus v3 · v1.1.24</p><p>Commitment spend validator (10-state lifecycle + waterfall), gift-card sample validator. CIP-57 blueprint, 6 validators.</p></div>
<div class="card"><div class="big">Off-chain</div><p class="mono">MeshJS builders · TypeScript</p><p>publish · fund · settle · dispute … builders driven by the blueprint; reference scripts deployed to preprod.</p></div>
<div class="card"><div class="big">App</div><p class="mono">Next.js · TS protocol engine</p><p>19-route console: Studio, Exchange, Settlement, Graph, Treasury, Evidence, Governance, Developer Gateway. Engine is the off-chain projection of the same lifecycle.</p></div></div>
<p style="margin-top:5mm">Plus a Yaci DevKit devnet e2e harness and a Koios preprod read adapter. The UI labels chain state honestly: <span class="a">“simulated” unless the live preprod adapter is selected.</span></p>'''))

slides.append(S(6,f'''<div class="k">Live proof — Cardano preprod, 11 Dec 2026</div><h2>Deployed. Exercised. <span class="a">Disclosed.</span></h2>
<table><tr><th>REFERENCE SCRIPT</th><th>TX (SHORT)</th><th>BLOCK</th></tr>
<tr><td class="mono">commitment.commitment.spend</td><td class="mono">9ad58e48…3714</td><td class="mono">5,516,429</td></tr>
<tr><td class="mono">giftcard.gift_card.mint</td><td class="mono">57758023…4473</td><td class="mono">5,516,432</td></tr>
<tr><td class="mono">giftcard.redeem.spend</td><td class="mono">a9b155b5…1d</td><td class="mono">5,516,434</td></tr></table>
<div class="grid2" style="margin-top:5mm">
<div class="card"><p><b class="g">Settled on-chain:</b> full lifecycle execute-settle at <b>block 5,516,537</b> — principal 4 + 6 ADA, yield 1 + 1.5 ADA, collateral 5 ADA.</p></div>
<div class="card"><p><b class="a">Disclosed, not hidden:</b> E2E runs 1–2 (15 ADA each) remain <b>locked in Settling</b> at the script address — payout lines fell below ledger min-UTxO and the builder correctly refused. Recovery needs a director decision.</p></div></div>
<p class="small" style="margin-top:4mm">Full hashes, script addresses and the failure analysis: DEPLOYMENT.md · off-chain/E2E-REPORT.md section 9 · AUDIT-REPORT.md. A settled preprod run demonstrates behaviour, not safety.</p>'''))

slides.append(S(7,f'''<div class="k">Product tour — the real app</div><h2>From obligation to settlement, in one console</h2>
<div class="grid3">
<div><img class="shot" src="{SHOT['03-commitment-studio.png']}"><p class="small">Commitment Studio — 9-step creation wizard with waterfall simulation</p></div>
<div><img class="shot" src="{SHOT['04-exchange.png']}"><p class="small">Exchange — fund verified, published commitments</p></div>
<div><img class="shot" src="{SHOT['06-commitment-graph.png']}"><p class="small">Commitment Graph — dependencies &amp; flows, inspectable</p></div></div>'''))

slides.append(S(8,f'''<div class="k">Settlement waterfall</div><h2>Every lovelace accounted for — by construction</h2>
<div class="grid2"><div class="card"><p class="mono">1 · Protocol fee (settlement bps)<br>2 · Provider principal (pro rata)<br>3 · Provider yield<br>4 · Collateral release<br>5 · Originator remainder</p></div>
<div class="card"><p>The sum of all lines equals the input <b>exactly</b> — conservation is checked in the validator and previewed in the Studio simulator before signing. If payout lines fall below ledger minimum UTxO, the builder refuses rather than bricking funds into dust — the disclosed runs 1–2 lesson, now a tested guard.</p></div></div>
<p style="margin-top:5mm">No guaranteed yields — ever. Yield is a term of a specific commitment, funded by a specific obligor, under specific collateral.</p>'''))

slides.append(S(9,f'''<div class="k">Market — labelled assumptions</div><h2>Where commitment-native finance fits</h2>
<div class="grid3">
<div class="card"><div class="big">SMB &amp; supplier finance</div><p>Milestone and invoice-style obligations with evidence attached — the Studio’s first templates.</p></div>
<div class="card"><div class="big">DAO &amp; treasury desks</div><p>Time-bound treasury commitments with auditable settlement, instead of multisig-and-spreadsheet.</p></div>
<div class="card"><div class="big">Infrastructure milestones</div><p>Installments that cannot settle until funding + milestone conditions are met — graph-enforced.</p></div></div>
<p style="margin-top:5mm"><b>Assumptions, not traction:</b> sizing below is a hypothesis to validate with design partners, not a measured market. <span class="a">No customers, revenue or volume are claimed.</span> We are pre-revenue on preprod; first paid subscriptions are the validation event.</p>'''))

slides.append(S(10,f'''<div class="k">Business model — labelled assumptions</div><h2>Priced proposals, implemented mechanics</h2>
<table><tr><th>TIER</th><th>PRICE*</th><th>INCLUDES</th></tr>
<tr><td>Community</td><td>$0</td><td>Public markets, read-only registries</td></tr>
<tr><td>Professional</td><td>$49 / mo</td><td>Portfolio tools, Risk Observatory, Developer Gateway API</td></tr>
<tr><td>Business</td><td>$299 / mo</td><td>Treasury workflows, priority settlement orchestration, signed webhooks</td></tr>
<tr><td>Institutional</td><td>Negotiated</td><td>Dedicated liquidity, SLAs</td></tr></table>
<p style="margin-top:5mm">Plus <b>usage-based protocol fees</b> carried in the commitment datum and enforced by validator + engine waterfall math. *Prices are proposals (code-labelled as such), not validated willingness-to-pay. Costs today: testnet ADA + one small VPS — cash-positive at the first Business/Institutional subscription once mainnet is decided. Payments rails (Paystack) are sandbox-honest: 503 without keys, HMAC-verified webhooks.</p>'''))

slides.append(S(11,f'''<div class="k">Roadmap &amp; security status</div><h2>Honest today, hardened next</h2>
<div class="grid2">
<div class="card"><p><b>Security status</b></p><ul><li><span class="a">Unaudited — no audit claimed</span> (validators, builders, app)</li><li>Threat model + hardening in AUDIT-REPORT: CSP/HSTS, signed sessions, idempotency, RBAC, corrupt-state backup</li><li>Disclosed v1 trust assumption: oracle/arbitrator are single-operator hot keys</li></ul></div>
<div class="card"><p><b>Roadmap</b></p><ul><li>Director decision + recovery path for locked runs 1–2</li><li>Multisig custody for oracle/arbitrator roles</li><li>Independent audit → mainnet deployment decision</li><li>Postgres projection as system of record (JSON adapter today)</li></ul></div></div>'''))

slides.append(S(12,f'''<div class="k">Team · license · contact</div><h2>Open-source, verifiable, <span class="v">Apache-2.0</span></h2>
<div class="grid2">
<div class="card"><p><b>Otema Okot Araa Andrew</b> — founder &amp; repository author<br><span class="mono">GitHub: BROCKUGANDA · AI Azimara</span></p>
<p style="margin-top:3mm">Everything in this repo is inspectable: validators, builders, app, deploy records and failure disclosures ship together.</p></div>
<div class="card"><p><b>Contact</b></p><p class="mono">Live app: rhestra.aiazimara.com<br>Repo: github.com/BROCKUGANDA/rhestra</p>
<p style="margin-top:3mm" class="a">OWNER-TO-FILL: team contact email · security disclosure contact</p></div></div>
<p style="margin-top:6mm" class="big">Own your commitments. Verify everything.</p>'''))

html=f"<!doctype html><html><head><meta charset='utf-8'><style>{CSS}</style></head><body>{''.join(slides)}</body></html>"
work=Path(r"C:\RHESTRA\pitch-work"); work.mkdir(exist_ok=True)
(work/"pitch.html").write_text(html,encoding="utf-8")
with sync_playwright() as p:
    b=p.chromium.launch(headless=True)
    pg=b.new_page(viewport={"width":1600,"height":900})
    pg.goto("file:///"+str(work/"pitch.html").replace("\\","/"),wait_until="networkidle")
    pg.wait_for_timeout(1500)
    pdf=pg.pdf(width="297mm",height="167mm",print_background=True,prefer_css_page_size=True)
    b.close()
for dest in [Path(r"C:\RHESTRA\pitch\RHESTRA-pitch.pdf"),Path(r"C:\Users\HP\rhestra-final\pitch\RHESTRA-pitch.pdf")]:
    dest.parent.mkdir(parents=True,exist_ok=True); dest.write_bytes(pdf)
    print(dest, len(pdf))
import subprocess
print(subprocess.run(["pdfinfo",str(Path(r"C:\RHESTRA\pitch\RHESTRA-pitch.pdf"))],capture_output=True,text=True).stdout[:500])
