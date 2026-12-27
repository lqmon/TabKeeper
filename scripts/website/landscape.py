# Makes dusk.jpg (the website keeps a 2000 px wide copy in website/assets). Needs numpy, scipy and Pillow.
# A landscape at dusk, generated: ridges fading into haze, lit from the low sun on the right.
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter,zoom
W,H=2400,1500;r=np.random.default_rng(8)
def n1(o0,octs,p=.52):
    x=np.linspace(0,1,W);y=np.zeros(W)
    for o in range(octs):
        k=int(o0*2**o)+2;y+=p**o*np.interp(x*(k-1),np.arange(k),r.uniform(-1,1,k)) if o>3 else p**o*np.interp(x,np.linspace(0,1,W),zoom(r.uniform(-1,1,k+3),W/(k+3),order=3)[:W])
    return y
def n2(sx,sy,octs):
    y=np.zeros((H,W))
    for o in range(octs):
        g=r.standard_normal((max(3,int(H/sy*2**o)),max(3,int(W/sx*2**o))));z=zoom(g,(H/g.shape[0],W/g.shape[1]),order=1)[:H,:W];y+=.55**o*z
    return y
yy=np.linspace(0,1,H)[:,None];xx=np.linspace(0,1,W)[None]
stops=[(0,(58,84,122)),(.25,(112,133,165)),(.45,(196,176,180)),(.58,(240,196,164)),(.7,(250,214,172)),(1,(250,214,172))]
sky=np.stack([np.interp(yy[:,0],[s[0] for s in stops],[s[1][c] for s in stops]) for c in range(3)],1)[:,None,:]*np.ones((1,W,1))
sun=np.exp(-(((xx-.72)/.30)**2+((yy-.60)/.20)**2));sky+=sun[...,None]*np.array([38,24,-2])
cl=gaussian_filter(n2(1300,150,5),2);cl=np.clip((cl-.35)*.75,0,1)*np.exp(-((yy-.27)/.17)**2);sky=sky*(1-.5*cl[...,None])+np.array([250,214,200])*(.5*cl[...,None])
img=sky.copy();haze=np.array([238,196,170.]);cols=[(168,160,176),(136,138,160),(102,112,136),(70,84,106),(42,56,72),(20,30,38)]
base=[.565,.615,.675,.745,.83,.93];amp=[.055,.06,.07,.07,.06,.045]
for i in range(6):
    ridge=(base[i]-amp[i]*(n1([5,6,5,4,4,3][i],8,.5)))
    if i>=4: # conifers along the near ridges
        s=[5,9][i-4];cx=np.arange(0,W,s);h=r.uniform(.3,1,len(cx))*[.010,.024][i-4];t=np.zeros(W)
        for c,hh in zip(cx+r.integers(-2,3,len(cx)),h):
            a,b=max(0,c-s),min(W,c+s);t[a:b]=np.maximum(t[a:b],hh*(1-abs(np.arange(a,b)-c)/s)**.8)
        ridge=ridge-t
    d=(yy-ridge[None]);m=np.clip(d*H/1.6+.5,0,1)
    tex=n2([260,240,200,170,130,80][i],[120,110,100,90,60,40][i],5);gx=np.gradient(gaussian_filter(tex,3),axis=1)
    c=np.array(cols[i],float)[None,None]*(1+np.clip(gx*[2.2,2.8,3.2,3.6,3,2][i],-.28,.28))[...,None]
    c=c*(1+.05*tex[...,None]*(.4+.12*i))
    mist=np.exp(-np.clip(d,0,1)/[.03,.035,.045,.05,.05,.2][i])*0+np.clip(d/[.09,.1,.11,.13,.16,1][i],0,1)*[.62,.6,.55,.45,.25,0][i]
    mist=mist*(1+.25*gaussian_filter(n2(900,120,3),6));mist=np.clip(mist,0,.85);hc=haze*(1-.1*i)+sun[...,None]*np.array([14,8,0])
    c=c*(1-mist[...,None])+hc*mist[...,None];img=img*(1-m[...,None])+c*m[...,None]
img=gaussian_filter(img,(.7,.7,0));img+=gaussian_filter(r.standard_normal((H,W)),.6)[...,None]*4
img=np.clip(img,0,255);v=1-.16*(((xx-.5)/.72)**2+((yy-.5)/.8)**2);img*=v[...,None]
Image.fromarray(np.clip(img,0,255).astype(np.uint8)).save('dusk.jpg',quality=86,optimize=True,progressive=True)
