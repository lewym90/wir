import cairocffi as cairo, math
from PIL import Image, ImageFilter, ImageChops
S=1024
def warstwa(rysuj):
    s=cairo.ImageSurface(cairo.FORMAT_ARGB32,S,S); c=cairo.Context(s); rysuj(c); s.flush()
    return Image.frombuffer('RGBA',(S,S),bytes(s.get_data()),'raw','BGRA',0,1)
cx=cy=S/2; R=S*0.215
def tlo(c):
    g=cairo.RadialGradient(cx,cy*0.98,0,cx,cy,S*0.75); g.add_color_stop_rgb(0,.16,.10,.05); g.add_color_stop_rgb(.55,.035,.03,.028); g.add_color_stop_rgb(1,.012,.012,.012)
    c.set_source(g); c.paint()
    g=cairo.RadialGradient(cx,cy,R*0.9,cx,cy,S*0.48); g.add_color_stop_rgba(0,1,.66,.33,.42); g.add_color_stop_rgba(.5,.85,.45,.18,.12); g.add_color_stop_rgba(1,0,0,0,0)
    c.set_source(g); c.paint()
def dysk(c, polowa):
    c.save(); c.translate(cx,cy); c.rotate(math.radians(-11)); c.scale(1,0.25)
    if polowa!='tyl': c.rectangle(-S,0,2*S,S); c.clip()
    for r,a,w in [(R*1.6,.14,R*1.2),(R*1.62,.4,R*.7),(R*1.64,.85,R*.34),(R*1.62,1,R*.1)]:
        g=cairo.LinearGradient(-R*2,0,R*2,0)
        g.add_color_stop_rgba(0,.75,.35,.12,a*.5); g.add_color_stop_rgba(.3,1,.72,.42,a); g.add_color_stop_rgba(.5,1,.93,.8,a); g.add_color_stop_rgba(.75,.95,.6,.3,a); g.add_color_stop_rgba(1,.6,.28,.1,a*.4)
        c.set_source(g); c.set_line_width(w/0.25*0.25); c.arc(0,0,r,0,2*math.pi); c.stroke()
    c.restore()
def halo(c):
    for w,a in [(R*.5,.12),(R*.22,.35),(R*.09,.85),(R*.035,1)]:
        g=cairo.LinearGradient(cx-R,cy-R,cx+R,cy+R); g.add_color_stop_rgba(0,1,.95,.85,a); g.add_color_stop_rgba(.5,1,.68,.36,a); g.add_color_stop_rgba(1,.9,.5,.2,a*.7)
        c.set_source(g); c.set_line_width(w); c.arc(cx,cy,R*1.03,0,2*math.pi); c.stroke()
def horyzont(c):
    g=cairo.RadialGradient(cx,cy*0.97,0,cx,cy,R); g.add_color_stop_rgb(0,.05,.045,.04); g.add_color_stop_rgb(1,0,0,0)
    c.set_source(g); c.arc(cx,cy,R,0,2*math.pi); c.fill()
img=warstwa(tlo)
for f,bl in [(lambda c: dysk(c,'tyl'),3),(halo,2)]:
    w=warstwa(f); img=Image.alpha_composite(img, w.filter(ImageFilter.GaussianBlur(14))); img=Image.alpha_composite(img, w.filter(ImageFilter.GaussianBlur(bl)))
img=Image.alpha_composite(img, warstwa(horyzont).filter(ImageFilter.GaussianBlur(1.5)))
w=warstwa(lambda c: dysk(c,'przod')); img=Image.alpha_composite(img, w.filter(ImageFilter.GaussianBlur(14))); img=Image.alpha_composite(img, w.filter(ImageFilter.GaussianBlur(2)))
img=img.convert('RGB')
img.save('/tmp/ik/pelna.png')
for n in [512,192,180,32]: img.resize((n,n),Image.LANCZOS).save(f'ikony/ikona-{n}.png')
# maskowalna: ten sam obraz pomniejszony do bezpiecznej strefy
m=Image.new('RGB',(S,S),(5,5,5)); m.paste(img.resize((int(S*.8),int(S*.8)),Image.LANCZOS),(int(S*.1),int(S*.1)))
m.resize((512,512),Image.LANCZOS).save('ikony/ikona-maskable-512.png')
