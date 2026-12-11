"""Assemble demo-video.mp4: title card + real Playwright webm + end card, burned captions + SRT.
Screen-capture+ffmpeg chosen over HyperFrames: journeys must be the REAL app; HyperFrames
composes HTML scenes and would require recreating screens (fabrication risk). Skills read."""
import json, subprocess, textwrap
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

WORK=Path(r"C:\RHESTRA\pitch-work"); WORK.mkdir(exist_ok=True)
SEGS=json.loads((WORK/"segments.json").read_text())
# Trim 29.5s dead wait in Exchange segment (fund-button timeout) — real app, smooth cut.
CUT0,CUT1=98.5,128.0; SHIFT=CUT1-CUT0
for s in SEGS:
    if s["name"]=="publish": s["label"]="Sign & publish: collateral lock + PublishCommitment — guards listed before signing"
    if s["t"]>CUT0: s["t"]=round(s["t"]-SHIFT if s["t"]>=CUT1 else CUT0,2)
WEBM=next((WORK/"video").glob("*.webm"))
PUB=Path(r"C:\RHESTRA\rhestra\public")
OB=(8,11,19,255); PORC=(232,234,242,255); MIST=(153,163,181,255); VIO=(155,135,255,255)
def font(p,sz):
    for f in [r"C:\Windows\Fonts\arialbd.ttf",r"C:\Windows\Fonts\arial.ttf"]:
        if Path(f).exists() and ("bd" in f)==p: return ImageFont.truetype(f,sz)
    return ImageFont.truetype(r"C:\Windows\Fonts\arial.ttf",sz)
def card(title,sub,foot,out):
    img=Image.new("RGB",(1920,1080),OB[:3]); d=ImageDraw.Draw(img,"RGBA")
    for gx in range(0,1920,64): d.line([gx,0,gx,1080],fill=(153,163,181,14),width=1)
    for gy in range(0,1080,64): d.line([0,gy,1920,gy],fill=(153,163,181,14),width=1)
    lock=Image.open(PUB/"assets/lockup-violet-on-obsidian.png").convert("RGBA")
    lock.thumbnail((760,760)); img.paste(lock,(140,300),lock)
    d.text((140,760),title,font=font(True,64),fill=PORC)
    d.text((140,850),sub,font=font(False,40),fill=MIST)
    d.text((140,970),foot,font=font(False,30),fill=VIO)
    img.save(out)
card("Real app. Real lifecycle.","Commitment Studio → Exchange → Settlement waterfall → Graph","Cardano preprod · simulated in-app · unaudited — no audit claimed",WORK/"title.png")
card("Own your commitments.","Verify everything.  ·  rhestra.aiazimara.com","Apache-2.0 · Reference scripts live on preprod (blocks 5516429–5516537)",WORK/"end.png")
card("RHESTRA","Commitment-native finance on Cardano","",WORK/"poster_src.png")

# caption PNGs
def caption_png(text,out):
    img=Image.new("RGBA",(1920,1080),(0,0,0,0)); d=ImageDraw.Draw(img)
    lines=textwrap.wrap(text,width=78)
    h=44*len(lines)+36; y0=1080-h-44
    d.rounded_rectangle([180,y0,1740,y0+h],radius=22,fill=(8,11,19,205),outline=(155,135,255,160),width=2)
    for i,l in enumerate(lines):
        tw=d.textlength(l,font=font(False,36))
        d.text(((1920-tw)/2,y0+20+i*44),l,font=font(False,36),fill=PORC)
    img.save(out)
caps=[]
for i in range(len(SEGS)-1):
    s=SEGS[i]
    if not s["label"]: continue
    end=SEGS[i+1]["t"]
    p=WORK/f"cap{i}.png"; caption_png(s["label"],p); caps.append((p,s["t"],end))
print("captions",len(caps),"webm",WEBM.name)

def run(cmd):
    print(" ".join(cmd[1:4]),"...")
    r=subprocess.run(cmd,capture_output=True,text=True)
    if r.returncode!=0: print(r.stderr[-3000:]); raise SystemExit(r.returncode)
# probe webm duration
pr=subprocess.run(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",str(WEBM)],capture_output=True,text=True)
dur=float(pr.stdout.strip()); print("webm dur",dur)
TITLE=5.0
# normalize webm
if not (WORK/"journey.mp4").exists():
    run(["ffmpeg","-y","-i",str(WEBM),"-filter_complex",f"[0:v]fps=30,scale=1920:1080:flags=lanczos,trim=end={CUT0},setpts=PTS-STARTPTS[a];[0:v]fps=30,scale=1920:1080:flags=lanczos,trim=start={CUT1},setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1:a=0,format=yuv420p[out]","-map","[out]","-c:v","libx264","-preset","veryfast","-crf","20","-an",str(WORK/"journey.mp4")])
inputs=["ffmpeg","-y","-loop","1","-t",str(TITLE),"-i",str(WORK/"title.png"),"-i",str(WORK/"journey.mp4"),"-loop","1","-t","5","-i",str(WORK/"end.png")]
for p,_,_ in caps: inputs+=["-loop","1","-i",str(p)]
fc=f"[0:v][1:v][2:v]concat=n=3:v=1:a=0[base];"
for i,(p,t0,t1) in enumerate(caps):
    sz=TITLE+t0; ez=TITLE+t1
    src="base" if i==0 else f"v{i-1}"
    fc+=f"[{src}][{3+i}:v]overlay=0:0:enable='between(t,{sz:.2f},{ez:.2f})'[v{i}];"
fc=fc.rstrip(";")+f";[v{len(caps)-1}]format=yuv420p[outv]"
inputs+=["-filter_complex",fc,"-map","[outv]","-c:v","libx264","-preset","veryfast","-crf","23","-movflags","+faststart",str(WORK/"demo-video.mp4")]
run(inputs)
# poster: title frame
run(["ffmpeg","-y","-ss","2","-i",str(WORK/"demo-video.mp4"),"-frames:v","1",str(WORK/"demo-poster.png")])
# SRT sidecar
def ts(t):
    h=int(t//3600); m=int(t%3600//60); s=int(t%60); ms=int((t-int(t))*1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"
srt=""
n=0
for p,t0,t1 in caps:
    n+=1; srt+=f"{n}\n{ts(TITLE+t0)} --> {ts(TITLE+t1)}\n{SEGS[[c[0] for c in caps].index(p)]['label'] if False else ''}\n\n"
# rebuild srt properly with labels
srt=""; n=0
for i in range(len(SEGS)-1):
    if not SEGS[i]["label"]: continue
    n+=1; srt+=f"{n}\n{ts(TITLE+SEGS[i]['t'])} --> {ts(TITLE+SEGS[i+1]['t'])}\n{SEGS[i]['label']}\n\n"
(WORK/"demo-captions.srt").write_text(srt,encoding="utf-8")
for dest in [Path(r"C:\RHESTRA\pitch"),Path(r"C:\Users\HP\rhestra-final\pitch")]:
    dest.mkdir(parents=True,exist_ok=True)
    for f in ["demo-video.mp4","demo-poster.png","demo-captions.srt"]:
        (dest/f).write_bytes((WORK/f).read_bytes()); print(dest/f,(dest/f).stat().st_size)
r=subprocess.run(["ffprobe","-v","error","-show_entries","format=duration,size:stream=codec_name,width,height,r_frame_rate","-of","default=noprint_wrappers=1",str(WORK/"demo-video.mp4")],capture_output=True,text=True)
print(r.stdout)
