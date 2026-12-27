# Renders the website film's music: website/assets/score.mp3. Needs Python with numpy and scipy, ffmpeg,
# and the recordings (not kept in this repository). In an empty folder:
#   npm --prefix npm init -y
#   npm --prefix npm i --ignore-scripts @audio-samples/piano-mp3-velocity5 @audio-samples/piano-mp3-velocity11 \
#     tonejs-instrument-cello-mp3 tonejs-instrument-violin-mp3
#   python3 <repo>/scripts/website/score.py
#   ffmpeg -i score.wav -b:a 160k score.mp3
# The times are the film's cuts; keep them in step with website/film.js. The site's footer credits the makers.
# Score from recorded instruments: Salamander Grand Piano (Alexander Holm, CC BY 3.0), cello and violin
# samples from tonejs-instruments (CC BY 3.0). Rendered here, in time with the film.
import numpy as np,subprocess,glob,os
from functools import lru_cache
from scipy.signal import butter,sosfilt,fftconvolve,resample_poly
from scipy.io import wavfile
SR=44100;START=2.4;L=28.5;N=int(SR*L);rng=np.random.default_rng(11);M='npm/node_modules/'
S={'C':0,'Cs':1,'C#':1,'D':2,'Ds':3,'D#':3,'E':4,'F':5,'Fs':6,'F#':6,'G':7,'Gs':8,'A':9,'As':10,'B':11}
mid=lambda n:S[n[:-1]]+12*(int(n[-1])+1)
@lru_cache(None)
def load(f,ch=2):
    r=subprocess.run(['ffmpeg','-v','error','-i',f,'-ac',str(ch),'-ar',str(SR),'-f','f32le','-'],capture_output=True).stdout
    x=np.frombuffer(r,np.float32).reshape(-1,ch).astype(float);e=abs(x).max(1);on=max(0,np.argmax(e>.06*e.max())-int(.004*SR));return x[on:]
P={v:{mid(os.path.basename(f).split('v')[0]):f for f in glob.glob(f'{M}@audio-samples/piano-mp3-velocity{v}/audio/*.mp3')} for v in(5,11)}
ST={k:{mid(os.path.basename(f)[:-4]):f for f in glob.glob(f'{M}tonejs-instrument-{k}-mp3/*.mp3') if ' ' not in os.path.basename(f)} for k in('cello','violin')}
def shift(x,semi):
    r=2**(semi/12);n=int(len(x)/r);i=np.arange(n)*r;return np.stack([np.interp(i,np.arange(len(x)),x[:,c]) for c in range(x.shape[1])],1)
def add(b,at,y,g=1):
    i=max(0,int(at*SR));y=y[:max(0,N-i)];b[i:i+len(y)]+=y*g
def piano(b,at,notes,dur,vel=.5,spread=.012):
    for k,n in enumerate(notes.split()):
        m=mid(n);v=11 if vel>.55 else 5;s=min(P[v],key=lambda q:abs(q-m));x=shift(load(P[v][s]),m-s)
        n_=min(len(x),int((dur+.5)*SR));y=x[:n_].copy();r=int(.5*SR);y[-r:]*=np.linspace(1,0,min(r,n_))[:,None]**1.6
        add(b,at+k*spread+rng.uniform(-.006,.008),y,vel*rng.uniform(.93,1.07)*(1.5 if v==5 else 1))
def string(b,at,n,dur,kind='cello',vel=.3,att=.18,rel=.5,voices=1,pan=0,swell=0):
    m=mid(n);near=sorted(ST[kind],key=lambda q:abs(q-m))
    for v in range(voices):
        s=near[min(v%3,len(near)-1)] if voices>1 else near[0]
        x=shift(load(ST[kind][s],1),m-s+(rng.uniform(-.09,.09) if voices>1 else 0))[:,0]
        want=int((dur+rel)*SR)
        if len(x)<want: # carry a sustained bow on by crossfading its middle
            a,z=int(len(x)*.3),int(len(x)*.72);loop=x[a:z];cf=int(.25*SR);out=x[:z].copy()
            while len(out)<want:
                w=np.linspace(0,1,cf);out[-cf:]=out[-cf:]*np.sqrt(1-w)+loop[:cf]*np.sqrt(w);out=np.concatenate([out,loop[cf:]])
            x=out
        x=x[:want].copy();t=np.arange(len(x))/SR;env=np.minimum(1,t/att)**1.3*np.clip((dur+rel-t)/rel,0,1)**1.2*(1+swell*np.clip(t/dur,0,1))
        p=(pan+(rng.uniform(-.45,.45) if voices>1 else 0)+1)*np.pi/4
        add(b,at+(rng.uniform(0,.05) if voices>1 else 0),np.stack([x*np.cos(p),x*np.sin(p)],1)*env[:,None],vel/np.sqrt(voices)*1.3)
A=np.zeros((N,2));C=np.zeros((N,2));T=np.arange(N)/SR
# An ordinary afternoon: a quiet piano figure
for s,ns in[(2.4,'C3 G3 E4 G3'),(4.0,'A2 E3 C4 E3'),(5.6,'F2 C3 A3 C3'),(7.2,'G2 D3 B3 D3')]:
    for i,n in enumerate(ns.split()):piano(A,s+i*.4,n,min(1.9,8.95-s-i*.4),.36 if i==0 else .26)
for at,n,d,v in[(2.4,'E5',.9,.42),(3.2,'D5',.4,.33),(3.6,'E5',.5,.38),(4.0,'C5',1.0,.42),(4.8,'E5',.5,.36),(5.2,'G5',.5,.4),(5.6,'A5',.9,.47),(6.4,'G5',.5,.4),(6.8,'E5',.5,.38),(7.2,'D5',.7,.42),(7.6,'G4 B4',1.2,.34),(8.4,'D5',.45,.3)]:piano(A,at,n,d,v)
cut=np.clip((8.98-T)/.05,0,1)+(T>9.1);A*=np.minimum(1,cut)[:,None]            # the power goes
# After the restart
piano(A,9.7,'A1 A2 E3',2.6,.3);piano(A,10.5,'C5',1.6,.26)
piano(A,12.1,'F2 C3',2.2,.26);piano(A,12.9,'A4',.9,.24);piano(A,13.3,'C5',1.0,.24)
for at,n in[(14.1,'E5'),(14.45,'D5'),(14.8,'C5'),(15.15,'B4')]:piano(A,at,n,1.1,.28)
piano(A,15.15,'E2 B2',1.2,.26)
string(A,15.9,'C4',.8,vel=.18,att=.16,rel=.22);string(A,16.7,'B3',.55,vel=.17,att=.1,rel=.2);string(A,17.25,'A3',1.2,vel=.18,att=.1,rel=.5)
piano(A,16.0,'A1 E3',2.4,.26)
# Something is different: it gathers
piano(C,18.2,'E6',1.6,.2);piano(C,18.4,'B5',1.6,.2)
string(C,18.5,'F3',1.0,vel=.17,att=.4,rel=.3,voices=3,swell=.5);string(C,19.5,'G3',1.0,vel=.24,att=.25,rel=.12,voices=3,swell=.7)
string(C,18.9,'C5',.7,'violin',.08,.4,.25,3,swell=.5);string(C,19.5,'D5',1.0,'violin',.12,.3,.1,4,swell=.9)
for i in range(8):piano(C,18.9+i*.2,'G4' if i%2 else 'D4',.5,.14+.025*i)
# Back
for s,lo,ar,ce,vi,d in[(20.5,'C2 G2 C3','E4 G4 C5 G4 E5 C5','C3 G3 E4','E5 G5 C5',1.25),(21.7,'F1 F2 C3','F4 A4 C5 A4 F5 C5','F2 C3 A3','F5 A5 C5',1.25),(22.9,'G1 G2 D3','D4 G4 B4 G4 D5','G2 D3 B3','D5 G5 B5',1.15),(24.0,'C2 C3 G3','E4 G4 C5 E5','C3 G3 E4','E5 G5 C6',2.5)]:
    big=1 if s!=22.9 else .9;piano(C,s,lo,d+.4,.62*big,.006)
    for i,n in enumerate(ar.split()):piano(C,s+i*.2,n,.9 if s<24 else 2.4,.44)
    for k,n in enumerate(ce.split()):string(C,s-.05,n,d,'cello',.24,.16,.45 if s<24 else 1.3,3,(k-1)*.3)
    for k,n in enumerate(vi.split()):string(C,s-.05,n,d,'violin',.13,.2,.45 if s<24 else 1.3,5,(k-1)*.4-.1)
for at,n,d in[(20.5,'G5',.9),(21.4,'A5',.3),(21.7,'C6',.9),(22.9,'B5',.6),(23.5,'D6',.5),(24.0,'C6',2.6)]:piano(C,at,n,d,.6)
# rooms: small and dull for the old recording, a hall for the return
def room(x,sec,hp,lp,mix):
    n=int(sec*SR);e=np.exp(-np.arange(n)/SR*6.9/sec);e[:int(.012*SR)]=0
    ir=sosfilt(butter(1,[hp,lp],'band',fs=SR,output='sos'),rng.standard_normal((n,2))*e[:,None],axis=0);ir/=np.sqrt((ir**2).sum(0))
    return x+mix*np.stack([fftconvolve(x[:,c],ir[:,c])[:N] for c in(0,1)],1)
A=room(A,1.1,150,3500,.35);C=room(C,2.4,180,6500,.42)
# the old print: mono optical track, a touch of flutter, dust, the projector in the room
o=sosfilt(butter(2,[90,5200],'band',fs=SR,output='sos'),A.mean(1));o/=np.sqrt((o[int(2.4*SR):int(8.9*SR)]**2).mean());o=np.tanh(o*.5)/.5
o=np.interp(T+.00045*np.sin(2*np.pi*.5*T)+.00012*np.sin(2*np.pi*6.3*T),T,o)
dust=np.zeros(N);ix=rng.integers(0,N,int(L*7));dust[ix]=rng.standard_normal(len(ix))**3*.5;dust=sosfilt(butter(1,[900,4500],'band',fs=SR,output='sos'),dust)
hiss=sosfilt(butter(1,[500,4000],'band',fs=SR,output='sos'),rng.standard_normal(N))*.006
mot=np.zeros(N)
for k,a in enumerate(np.arange(.15,L,1/24)):
    n=int(.022*SR);b=rng.standard_normal(n)*np.exp(-np.arange(n)/(.0045*SR));i=int((a+rng.normal(0,.0006))*SR);z=min(N,i+n);mot[i:z]+=b[:z-i]*(1 if k%2 else .6)
mot=sosfilt(butter(2,[180,1700],'band',fs=SR,output='sos'),mot)*.075+.006*np.sin(2*np.pi*98*T)+.004*np.sin(2*np.pi*196*T)
f=np.clip((21.2-T)/.7,0,1)*np.clip((T-START)/.5,0,1)
old=np.stack([o]*2,1)*np.clip((21.6-T)/1,0,1)[:,None]*.075+((dust*.13+hiss+mot*.42)*f)[:,None]*np.array([1,.94])
C*=.135/np.sqrt((C[int(20.6*SR):int(24*SR)]**2).mean())
# hand on the mouse: press and release
def click(b,at,g):
    for dt,k,fc in((0,1,2600),(.085,.55,3400)):
        n=int(.018*SR);x=rng.standard_normal(n)*np.exp(-np.arange(n)/(.0016*SR));x=sosfilt(butter(1,[fc*.5,fc*2],'band',fs=SR,output='sos'),x);x[:int(.004*SR)]+=.35*np.sin(2*np.pi*310*np.arange(int(.004*SR))/SR);add(b,at+dt,np.stack([x,x*.8],1),g*k)
K=np.zeros((N,2))
for i in range(1,7):click(K,4.8+i*.4,.07)
click(K,20.38,.17);click(K,22.6,.15);K=room(K,.35,300,5000,.25)
m=(old+C+K)*np.clip((27.6-T)/2.4,0,1)[:,None]**1.2
print('peak',round(abs(m).max(),2));m=np.where(abs(m)>.7,np.sign(m)*(.7+.25*np.tanh((abs(m)-.7)/.25)),m)
for a,b,n in[(2.4,8.9,'afternoon'),(9.05,9.6,'power off'),(9.7,15.8,'after'),(16,18,'cello'),(18.8,20.4,'gather'),(20.6,24,'return'),(24,26,'end')]:
    q=m[int(a*SR):int(b*SR)];print(f'{n:10} {20*np.log10(np.sqrt((q**2).mean())):.1f} dB',end='  ')
m=m[int(START*SR):]  # the film opens on the first title card
wavfile.write('score.wav',SR,(m*32767).astype(np.int16))
