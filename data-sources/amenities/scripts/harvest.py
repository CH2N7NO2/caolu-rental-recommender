import json,sys,time,threading
sys.path.insert(0,'scripts')
from q360 import q
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime,timezone,timedelta
TZ=timezone(timedelta(hours=8))
C=json.load(open('community_coords.json'))
pts={}
for c,v in C.items():
  if v: pts.setdefault((v['x'],v['y']),[]).append(c)
QUERIES=[("餐厅",1000),("快餐",1000),("菜市场",1500),("生鲜",1500),("超市",1500),("便利店",500),("快递",500),("驿站",500),("公园",1000),("卫生服务站",1500)]
try: res=json.load(open('raw/harvest_360.json'))
except Exception: res={}
lock=threading.Lock()
def job(pt):
  key="%s,%s"%pt
  for kw,rg in QUERIES:
    k2=key+"|"+kw
    if k2 in res: continue
    for attempt in range(3):
      try:
        r=q(kw,pt[0],pt[1],rg); r['captured_at']=datetime.now(TZ).isoformat(timespec='seconds'); r['range']=rg
        with lock: res[k2]=r
        break
      except Exception as e:
        time.sleep(5)
    time.sleep(1.5)
  return key
with ThreadPoolExecutor(3) as ex:
  for i,k in enumerate(ex.map(job,list(pts))):
    print(i,k,flush=True)
    with lock: json.dump(res,open('raw/harvest_360.json','w'),ensure_ascii=False)
json.dump(res,open('raw/harvest_360.json','w'),ensure_ascii=False)
print("done",len(res))
