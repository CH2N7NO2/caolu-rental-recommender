import sys,time,json
sys.path.insert(0,'scripts')
from q360 import q
from datetime import datetime,timezone,timedelta
TZ=timezone(timedelta(hours=8))
names=["曹路社区卫生服务中心","曹路社区卫生服务中心阳光苑分中心","民雪路941号","曹路社区卫生服务中心顾路分中心","顾曹路681号","金晓社区卫生服务站","长征医院浦东院区","金钻路1366号","龚新支路385号","上海市浦东新区肺科医院","曹路(地铁站)","顾唐路(地铁站)","民雷路(地铁站)","金海路(地铁站)"]
out={}
for n in names:
  r=q(n); out[n]={"url":r['url'],"captured_at":datetime.now(TZ).isoformat(timespec='seconds'),"pois":[p for p in r['pois'][:5] if p.get('x') and 121.55<p['x']<121.8 and 31.2<p['y']<31.35]}
  print(n,'|',[(p['name'],p.get('cat_new_name'),p['x'],p['y'],(p.get('address') or '')[:25]) for p in out[n]['pois'][:3]]); time.sleep(1)
json.dump(out,open('raw/fixed_points_360.json','w'),ensure_ascii=False,indent=1)
