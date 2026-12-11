"""Record real local-app journey with Playwright video; emit segment timings for captions."""
import json, time
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE="http://127.0.0.1:3000"
VID=Path(r"C:\RHESTRA\pitch-work\video"); VID.mkdir(parents=True,exist_ok=True)
for f in VID.glob("*.webm"): f.unlink()
EVID=Path(r"C:\RHESTRA\pitch-work\evidence.txt"); EVID.parent.mkdir(parents=True,exist_ok=True)
EVID.write_text("Rhestra demo run: purchase order evidence for solar pump shipment (demo document generated for this recording).\n",encoding="utf-8")
SEGS=[]; T0=[None]
def seg(pg,name,label):
    now=time.monotonic()
    if T0[0] is None: T0[0]=now
    SEGS.append({"name":name,"label":label,"t":round(now-T0[0],2)})
    print(name, SEGS[-1]["t"], label)
def dwell(pg,s): pg.wait_for_timeout(int(s*1000))
def click(pg,txt,timeout=8000):
    pg.get_by_role("button",name=txt).first.click(timeout=timeout)
def goto(pg,path):
    pg.goto(BASE+path,wait_until="networkidle",timeout=60000); pg.wait_for_timeout(1800)

with sync_playwright() as p:
    b=p.chromium.launch(headless=True)
    ctx=b.new_context(viewport={"width":1920,"height":1080},record_video_dir=str(VID),record_video_size={"width":1920,"height":1080})
    pg=ctx.new_page()
    goto(pg,"/")
    seg(pg,"home","RHESTRA — commitment-native finance on Cardano (preprod · simulated in-app)")
    dwell(pg,5)
    pg.mouse.wheel(0,900); dwell(pg,4)
    pg.mouse.wheel(0,900); dwell(pg,4)
    goto(pg,"/studio")
    seg(pg,"studio_type","Commitment Studio: define an obligation — type, terms, collateral, evidence")
    dwell(pg,3); click(pg,"Continue"); dwell(pg,2)
    seg(pg,"studio_terms","Terms: title and target amount (68,000 ADA)")
    pg.get_by_placeholder("Solar pump shipment settlement").fill("Solar pump shipment settlement")
    pg.get_by_placeholder("68000").fill("68000")
    pg.get_by_placeholder("What the obligation settles, and where repayment comes from.").fill("Supplier delivers solar pumps; payment releases on verified delivery evidence.")
    dwell(pg,4); click(pg,"Continue"); dwell(pg,2)
    seg(pg,"studio_window","Timing window and 110% collateral — the obligation is over-collateralised by design")
    dwell(pg,4); click(pg,"Continue"); dwell(pg,3); click(pg,"Continue"); dwell(pg,2)
    seg(pg,"studio_evidence","Evidence: upload proves the document hash before anything is published")
    # file input in evidence step
    try:
        pg.locator('input[type="file"]').first.set_input_files(str(EVID))
    except Exception as e: print("file err",e)
    pg.get_by_placeholder("Purchase order 2231 (signed)").fill("Purchase order 2231 (signed)")
    dwell(pg,4); click(pg,"Continue"); dwell(pg,2)
    seg(pg,"studio_sim","Dependencies, then simulate the deterministic settlement waterfall")
    dwell(pg,3); click(pg,"Continue"); dwell(pg,2)
    try: click(pg,"Run simulation at target")
    except Exception as e: print("simulate err",e)
    dwell(pg,5)
    click(pg,"Continue"); dwell(pg,2)
    seg(pg,"studio_review","Review, then create the draft commitment on the protocol engine")
    dwell(pg,3)
    try: click(pg,"Create draft commitment")
    except Exception as e: print("create err",e)
    dwell(pg,5); click(pg,"Continue"); dwell(pg,2)
    seg(pg,"wallet","Connect the simulated CIP-30 wallet (labelled simulated in the UI)")
    try:
        click(pg,"Connect wallet"); dwell(pg,3)
        pg.get_by_text("Nami (simulated)").click(); dwell(pg,4)
        pg.keyboard.press("Escape"); dwell(pg,2)
    except Exception as e: print("wallet err",e)
    seg(pg,"publish","Sign & publish: evidence hash + PublishCommitment — validator checks guards first")
    try: click(pg,"Sign both transactions")
    except Exception as e: print("sign err",e)
    dwell(pg,6)
    goto(pg,"/exchange")
    seg(pg,"exchange","Exchange: fund published commitments under explicit terms")
    dwell(pg,5)
    try:
        # fund our new commitment if present, else first fundable
        btn=pg.get_by_role("button",name="Fund commitment").first
        btn.click(); dwell(pg,4)
        amt=pg.locator('input').first
        print("exchange visible:", pg.locator('body').inner_text()[-800:])
    except Exception as e: print("fund err",e); dwell(pg,3)
    goto(pg,"/settlement")
    seg(pg,"oracle","Settlement is role-gated: switch identity to Settlement Oracle (RBAC demo)")
    try:
        pg.locator('button[title="Identity and role"]').first.click(); dwell(pg,3)
        pg.locator('button').filter(has_text="Attest, prepare, execute settlements").first.click(); dwell(pg,2)
        pg.locator('button[title="Identity and role"]').first.click(); dwell(pg,3)
        click(pg,"Apply identity"); dwell(pg,4)
    except Exception as e: print("oracle err",e); dwell(pg,3)
    goto(pg,"/settlement")
    seg(pg,"settlement","Settlement Network: prepare, then execute the deterministic waterfall")
    dwell(pg,5)
    for label in ["Prepare settlement","Execute waterfall"]:
        try:
            click(pg,label); dwell(pg,5)
        except Exception as e: print(label,"err",e)
    seg(pg,"settlement_done","Waterfall executed — fee, principal, yield, collateral release; sums conserve exactly")
    dwell(pg,5)
    goto(pg,"/graph")
    seg(pg,"graph","Commitment Graph: funding, dependencies and settlement flows, inspectable")
    dwell(pg,5)
    pg.mouse.move(960,540); pg.mouse.down(); pg.mouse.move(1150,480,steps=20); pg.mouse.up(); dwell(pg,4)
    goto(pg,"/treasury")
    seg(pg,"treasury","Treasury Console: obligations, collateral and runway in one view")
    dwell(pg,5)
    goto(pg,"/developers")
    seg(pg,"developers","Developer Gateway: blueprint, APIs and deployment manifest — preprod proof inside")
    dwell(pg,5)
    SEGS.append({"name":"end","label":"","t":round(time.monotonic()-T0[0],2)})
    ctx.close(); b.close()
print("segments written", len(SEGS))
Path(r"C:\RHESTRA\pitch-work\segments.json").write_text(json.dumps(SEGS,indent=1))
for f in VID.glob("*.webm"): print(f, f.stat().st_size)
