"""Final assembly: concat title+journey+end, burn captions via drawtext (single-input, fast)."""
import json, subprocess, textwrap
from pathlib import Path
WORK=Path(r"C:\RHESTRA\pitch-work")
SEGS=json.loads((WORK/"segments.json").read_text())
CUT0,CUT1=98.5,128.0; SHIFT=CUT1-CUT0; TITLE=5.0
for s in SEGS:
    if s["name"]=="publish": s["label"]="Sign & publish: collateral lock + PublishCommitment — guards listed before signing"
    if s["t"]>CUT0: s["t"]=round(s["t"]-SHIFT if s["t"]>=CUT1 else CUT0,2)
def run(cmd,label=""):
    print(label or cmd[1],flush=True)
    r=subprocess.run(cmd,capture_output=True,text=True)
    if r.returncode!=0: print(r.stderr[-2500:]); raise SystemExit(r.returncode)
run(["ffmpeg","-y","-loop","1","-t",str(TITLE),"-i",str(WORK/"title.png"),"-i",str(WORK/"journey.mp4"),
     "-loop","1","-t","5","-i",str(WORK/"end.png"),"-filter_complex","[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[out]",
     "-map","[out]","-c:v","libx264","-preset","veryfast","-crf","20","-an",str(WORK/"base.mp4")],"concat cards")
# caption textfiles (wrapped, 2 lines max)
filters=[]
labels=[]
for i in range(len(SEGS)-1):
    s=SEGS[i]
    if not s["label"]: continue
    lines=textwrap.wrap(s["label"].replace("—","-"),width=62)[:2]
    tf=WORK/f"cap{i}.txt"; tf.write_text("\n".join(lines),encoding="utf-8")
    sz=TITLE+s["t"]; ez=TITLE+SEGS[i+1]["t"]
    filters.append((tf,sz,ez)); labels.append((sz,ez,s["label"]))
font="C\\:/Windows/Fonts/arial.ttf"
fc=""
for i,(tf,sz,ez) in enumerate(filters):
    tf_s=str(tf).replace("\\","/").replace(":","\\:")
    dec=f"drawtext=fontfile='{font}':textfile='{tf_s}':fontcolor=white:fontsize=34:line_spacing=8:"
    dec+="box=1:boxcolor=black@0.72:boxborderw=20:x=(w-text_w)/2:y=h-150:"
    dec+=f"enable='between(t,{sz:.2f},{ez:.2f})'"
    prev="[0:v]" if i==0 else f"[v{i-1}]"
    fc+=(f";{prev}{dec}[v{i}]" if i else f"{prev}{dec}[v{i}]")
fc+=f";[v{len(filters)-1}]format=yuv420p[outv]"
run(["ffmpeg","-y","-i",str(WORK/"base.mp4"),"-filter_complex",fc,"-map","[outv]","-c:v","libx264","-preset","veryfast","-crf","21","-movflags","+faststart",str(WORK/"demo-video.mp4")],"captions")
run(["ffmpeg","-y","-ss","2","-i",str(WORK/"demo-video.mp4"),"-frames:v","1",str(WORK/"demo-poster.png")],"poster")
def ts(t):
    h=int(t//3600); m=int(t%3600//60); s=int(t%60); ms=int((t-int(t))*1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"
srt="".join(f"{n+1}\n{ts(a)} --> {ts(b)}\n{lab}\n\n" for n,(a,b,lab) in enumerate(labels))
(WORK/"demo-captions.srt").write_text(srt,encoding="utf-8")
for dest in [Path(r"C:\RHESTRA\pitch"),Path(r"C:\Users\HP\rhestra-final\pitch")]:
    dest.mkdir(parents=True,exist_ok=True)
    for f in ["demo-video.mp4","demo-poster.png","demo-captions.srt"]:
        (dest/f).write_bytes((WORK/f).read_bytes()); print(dest/f,(dest/f).stat().st_size)
r=subprocess.run(["ffprobe","-v","error","-show_entries","format=duration,size:stream=codec_name,width,height,r_frame_rate","-of","default=noprint_wrappers=1",str(WORK/"demo-video.mp4")],capture_output=True,text=True)
print(r.stdout)
