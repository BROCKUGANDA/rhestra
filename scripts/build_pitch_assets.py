"""Pitch assets: logo PNG set (same mark/geometry as gen_favicons.py) + real screenshots."""
import math, os, shutil, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

CANON = Path(r"C:\RHESTRA\rhestra\public")
FINAL = Path(r"C:\Users\HP\rhestra-final\rhestra\public")
OBSIDIAN = (8, 11, 19, 255)
VIOLET = (155, 135, 255, 255)

COLOR = dict(outer=(153,163,181,255), p1=(155,135,255,80), p2=(109,227,255,74),
             p3=(143,240,208,74), ca=(155,135,255,255), cb=(155,135,255,158),
             co=(232,234,242,255), ci=(155,135,255,255))
def mono(rgb, a_plane=70):
    return dict(outer=rgb+(255,), p1=rgb+(a_plane,), p2=rgb+(45,), p3=rgb+(45,),
                ca=rgb+(255,), cb=rgb+(170,), co=rgb+(255,), ci=rgb+(255,))
VIOLET_PAL = dict(outer=(155,135,255,255), p1=(155,135,255,110), p2=(155,135,255,70),
                  p3=(155,135,255,45), ca=(155,135,255,255), cb=(190,170,255,255),
                  co=(232,234,242,255), ci=(155,135,255,255))

def draw_symbol(d, s, o, pal):
    def P(x,y): return (o+x*s, o+y*s)
    d.polygon([P(24,4.6),P(41,14.4),P(41,33.6),P(24,43.4),P(7,33.6),P(7,14.4)],
              outline=pal["outer"], width=max(1,int(round(1.8*s))))
    d.polygon([P(24,10.5),P(30.6,26),P(17.4,26)], fill=pal["p1"])
    d.polygon([P(14.5,32),P(21.5,32),P(18,37.8)], fill=pal["p2"])
    d.polygon([P(33.5,32),P(26.5,32),P(30,37.8)], fill=pal["p3"])
    def bez(p0,p1,p2,p3,n=64):
        pts=[]
        for i in range(n+1):
            t=i/n; mt=1-t
            x=mt**3*p0[0]+3*mt*t*p1[0]*mt+3*mt*t*t*p2[0]+t**3*p3[0] if False else mt**3*p0[0]+3*mt**2*t*p1[0]+3*mt*t**2*p2[0]+t**3*p3[0]
            y=mt**3*p0[1]+3*mt**2*t*p1[1]+3*mt*t**2*p2[1]+t**3*p3[1]
            pts.append(P(x,y))
        return pts
    w=max(1,int(round(2.1*s)))
    ca=bez(P(9,31),P(16.5,31),P(20,24),P(24,24))+bez(P(24,24),P(28,24),P(31.5,17),P(39,17))[1:]
    cb=bez(P(39,31),P(31.5,31),P(28,24),P(24,24))+bez(P(24,24),P(20,24),P(16.5,17),P(9,17))[1:]
    d.line(ca, fill=pal["ca"], width=w, joint="curve")
    d.line(cb, fill=pal["cb"], width=w, joint="curve")
    cx,cy=P(24,24); r=3.2*s
    d.ellipse([cx-r,cy-r,cx+r,cy+r], fill=pal["co"])
    r2=1.5*s
    d.ellipse([cx-r2,cy-r2,cx+r2,cy+r2], fill=pal["ci"])

def render(size, pal, bg=None, pad=0.06):
    ss=2 if size<=512 else 1
    big=size*ss
    img=Image.new("RGBA",(big,big), bg if bg else (0,0,0,0))
    d=ImageDraw.Draw(img)
    s=big/48.0*(1-pad); o=(big-48*s)/2
    draw_symbol(d,s,o,pal)
    return img.resize((size,size), Image.LANCZOS)

def font(sz):
    for p in [r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\segoeuib.ttf"]:
        if Path(p).exists(): return ImageFont.truetype(p, sz)
    return ImageFont.load_default()

def lockup(pal, text_rgb, bg, path, sub=None):
    W,H=1800,480
    img=Image.new("RGBA",(W,H), bg if bg else (0,0,0,0))
    d=ImageDraw.Draw(img)
    s=8.2; o=30
    # draw symbol scaled into left cell via temp
    cell=render(420,pal,bg=None,pad=0.04)
    img.alpha_composite(cell,(20,30))
    d.text((480,150),"RHESTRA",font=font(120),fill=text_rgb)
    if sub: d.text((486,300),sub,font=font(42),fill=(153,163,181,255))
    img.save(path, optimize=True)

def build_logos():
    outs={}
    def put(name,img):
        outs[name]=img
    put("logo-color.png", render(1024,COLOR,None,0.08))
    put("logo-mono-white.png", render(1024,mono((255,255,255)),None,0.08))
    put("logo-mono-black.png", render(1024,mono((10,10,12)),None,0.08))
    put("logo-violet-on-obsidian.png", render(1024,VIOLET_PAL,OBSIDIAN,0.08))
    put("app-icon-512.png", render(512,COLOR,OBSIDIAN,0.10))
    for n,px in [("icon-16.png",16),("icon-32.png",32),("icon-48.png",48),
                 ("icon-192.png",192),("apple-touch-icon.png",180)]:
        put(n, render(px,COLOR,OBSIDIAN,0.08))
    # lockups saved directly
    lockups=[("lockup-color.png",COLOR,(232,234,242,255),None,"Commitment-native finance on Cardano"),
             ("lockup-mono-white.png",mono((255,255,255)),(255,255,255,255),None,"Commitment-native finance on Cardano"),
             ("lockup-mono-black.png",mono((10,10,12)),(10,10,12,255),None,"Commitment-native finance on Cardano"),
             ("lockup-violet-on-obsidian.png",VIOLET_PAL,(232,234,242,255),OBSIDIAN,"Commitment-native finance on Cardano")]
    for root in (CANON,FINAL):
        a=root/"assets"; a.mkdir(parents=True,exist_ok=True)
        for name,img in outs.items():
            img.save(a/name, optimize=True)
            if name.startswith("icon-") or name in ("apple-touch-icon.png",):
                img.save(root/name, optimize=True)
        # favicon.ico from 16/32/48 (existing convention: obsidian bg, same as gen_favicons.py)
        frames=[outs["icon-16.png"],outs["icon-32.png"],outs["icon-48.png"]]
        frames[0].save(root/"favicon.ico",format="ICO",sizes=[(16,16),(32,32),(48,48)],append_images=frames[1:])
        for name,pal,tr,bg,sub in lockups:
            lockup(pal,tr,bg,a/name,sub)
        # social: reuse existing og.png if present
        og=root/"og.png"
        if og.exists(): shutil.copy(og,a/"social-og-1200x630.png")
    print("logos done")

if __name__=="__main__":
    build_logos()
    for root in (CANON,FINAL):
        a=root/"assets"
        for f in sorted(a.iterdir()):
            print(root.parent.name if root.parent.name else root, f.name, f.stat().st_size)
