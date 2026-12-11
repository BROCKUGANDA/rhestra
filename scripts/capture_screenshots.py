"""Real screenshots of the local prod app (fresh seed state) via Playwright chromium."""
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE="http://127.0.0.1:3000"
ROUTES={
 "01-homepage.png":"/",
 "02-console-overview.png":"/console",
 "03-commitment-studio.png":"/studio",
 "04-exchange.png":"/exchange",
 "05-settlement.png":"/settlement",
 "06-commitment-graph.png":"/graph",
 "07-treasury.png":"/treasury",
 "08-capital-desk.png":"/capital",
 "09-evidence.png":"/evidence",
 "10-deployment-manifest.png":"/developers",
}
OUTS=[Path(r"C:\RHESTRA\rhestra\public\screenshots"),Path(r"C:\Users\HP\rhestra-final\rhestra\public\screenshots")]
for o in OUTS: o.mkdir(parents=True,exist_ok=True)

with sync_playwright() as p:
    b=p.chromium.launch(headless=True)
    pg=b.new_page(viewport={"width":1440,"height":900}, device_scale_factor=1)
    pg.goto(BASE+"/",wait_until="networkidle",timeout=60000); pg.wait_for_timeout(2500)
    # dismiss any cookie/announce overlay if present
    for name,route in ROUTES.items():
        pg.goto(BASE+route,wait_until="networkidle",timeout=60000)
        pg.wait_for_timeout(3000)
        path=OUTS[0]/name
        pg.screenshot(path=str(path))
        print(name, path.stat().st_size, pg.title())
    b.close()
for o in OUTS[1:]:
    for f in OUTS[0].iterdir(): shutil.copy(f,o/f.name)
