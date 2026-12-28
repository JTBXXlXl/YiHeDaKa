import ctypes,sys,time
from ctypes import wintypes
u=ctypes.windll.user32
u.SetProcessDPIAware()
u.GetForegroundWindow.restype=wintypes.HWND
u.SetWindowPos.argtypes=[wintypes.HWND,wintypes.HWND,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_uint]
choices=[]
@ctypes.WINFUNCTYPE(ctypes.c_bool,wintypes.HWND,wintypes.LPARAM)
def each(h,_):
 text=ctypes.create_unicode_buffer(400);u.GetWindowTextW(h,text,400)
 title=text.value or ''
 if u.IsWindowVisible(h) and (title==sys.argv[1] or sys.argv[1] in title):
  r=wintypes.RECT();u.GetWindowRect(h,ctypes.byref(r))
  if r.left>-10000 and r.right-r.left>300 and r.bottom-r.top>400: choices.append((0 if title==sys.argv[1] else 1,h,title))
 return True
for _ in range(20):
 choices.clear();u.EnumWindows(each,0)
 if choices: break
 time.sleep(.4)
assert choices,'Visible test project window missing for '+sys.argv[1]
choices.sort();h=choices[0][1]
if not (len(sys.argv)>2 and sys.argv[2]=='tap'):
 r=wintypes.RECT();u.GetWindowRect(h,ctypes.byref(r));point=wintypes.POINT(r.right-92,r.top+128);u.ScreenToClient(h,ctypes.byref(point));param=(point.y<<16)|(point.x&65535)
 for message,buttons in [(0x200,0),(0x201,1),(0x202,0)]:u.PostMessageW(h,message,buttons,param);time.sleep(.1)
 print('Native DevTools compile-toolbar click requested')
 sys.exit(0)
u.BringWindowToTop(h)
if len(sys.argv)>2 and sys.argv[2]=='tap':
 import json
 from PIL import Image,ImageGrab
 template=Image.open(sys.argv[3]).convert('RGB')
 def blobs(im,box):
  pix=im.load();seen=set();found=[]
  for y in range(box[1],box[3]):
   for x in range(box[0],box[2]):
    if (x,y) in seen or max(pix[x,y][:3])>12:continue
    todo=[(x,y)];seen.add((x,y));points=[]
    while todo:
     px,py=todo.pop();points.append((px,py))
     for qx,qy in [(px-1,py),(px+1,py),(px,py-1),(px,py+1)]:
      if box[0]<=qx<box[2] and box[1]<=qy<box[3] and (qx,qy) not in seen and max(pix[qx,qy][:3])<=12:
       seen.add((qx,qy));todo.append((qx,qy))
    if len(points)>300:
     xs=[p[0] for p in points];ys=[p[1] for p in points];b=[min(xs),min(ys),max(xs)+1,max(ys)+1]
     if b[2]-b[0]>40 and b[3]-b[1]>8:found.append((len(points),b))
  return sorted(found,reverse=True)
 tc=blobs(template,(20,0,template.width-20,min(100,template.height)))[0][1]
 r=wintypes.RECT();u.GetWindowRect(h,ctypes.byref(r));im=ImageGrab.grab(bbox=(r.left,r.top,r.right,r.bottom),all_screens=True).convert('RGB')
 candidates=blobs(im,(0,70,im.width,int(im.height*.75)))
 tw,th=tc[2]-tc[0],tc[3]-tc[1]
 candidates=[(n,b) for n,b in candidates if abs((b[2]-b[0])-tw)<4 and abs((b[3]-b[1])-th)<4]
 assert candidates,'Could not visually match simulator camera capsule'
 gc=candidates[0][1];origin=(gc[0]-tc[0],gc[1]-tc[1]);scale=template.width/float(sys.argv[6])
 x=round(r.left+origin[0]+float(sys.argv[4])*scale);y=round(r.top+origin[1]+float(sys.argv[5])*scale)
 assert r.left<x<r.right and r.top<y<r.bottom,'Refusing click outside test window'
 # Send to the verified project window client area; child hit-testing is flaky across DevTools versions.
 point=wintypes.POINT(x,y);u.ScreenToClient(h,ctypes.byref(point));param=(point.y<<16)|(point.x&65535)
 for message,buttons in [(0x200,0),(0x201,1),(0x202,0)]:u.PostMessageW(h,message,buttons,param);time.sleep(.1)
 print(json.dumps({'method':'Windows native WM_MOUSEMOVE / WM_LBUTTONDOWN / WM_LBUTTONUP','x':x,'y':y,'previewOrigin':origin,'previewScale':scale}))
