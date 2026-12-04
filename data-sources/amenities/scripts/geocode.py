import json,time,sys,re,math
sys.path.insert(0,'scripts')
from q360 import q
from datetime import datetime,timezone,timedelta
TZ=timezone(timedelta(hours=8))
src=open('/tmp/crr/data/listings.js',encoding='utf8').read()
data=json.loads(src[src.index('{'):src.rstrip().rstrip(';').rindex('}')+1])
comms=sorted({l['community'] for l in data['listings']})
HINT={"浦东佩玛自如寓":"佩玛自如寓","金领国际(公寓)":"金领国际 曹路","超煜共享社区":"超煜共享社区 川沙路","超煜公寓":"超煜公寓 民雷路","静雅公寓":"静雅公寓 民雷路","捷虹公寓":"捷虹公寓 民风路","窝趣轻社区":"窝趣 民雷路","轩椰公寓":"轩椰公寓 曹路","轩椰社区":"轩椰社区 春耘路","露美家花园精品公寓":"露美家 民雷路","露美家酒店式公寓":"露美家 金泰广场","浦东中惠棠里":"中惠棠里 曹路","黎鸿公寓":"黎鸿公寓 曹路","魔方公寓":"魔方公寓 顾唐路","宝龙城市广场(曹路)":"宝龙城市广场 曹路","浦峻澜庭":"浦峻澜庭","壹间公寓":"壹间公寓 曹路","爱法花园(一期)":"爱法花园 曹路","爱法花园(二期)":"爱法花园 曹路","民建新村":"民建新村 曹路","悦天地":"悦天地 曹路","阳光苑民耀路268弄":"民耀路268弄","阳光苑民同路176弄":"民同路176弄","阳光苑民耀路98弄":"民耀路98弄","阳光苑民耀路97弄":"民耀路97弄","阳光苑民同路10弄40弄":"民同路10弄","金群苑南区":"金群苑南区","金群苑北区":"金群苑北区","金海华城·达诚雅苑":"金海华城达诚雅苑","万科第五园":"万科第五园 曹路","万科蓝山":"万科蓝山 曹路"}
out={}
def inb(p): return p.get('x') and 121.60<=p['x']<=121.75 and 31.24<=p['y']<=31.32
for c in comms:
  kw=HINT.get(c,c)
  try: r=q(kw)
  except Exception as e: print(c,'ERR',e); continue
  cand=[p for p in r['pois'] if inb(p)]
  pref=[p for p in cand if p.get('cat_new_name') in ('小区/楼盘/住宅区','住宅区','公寓','宾馆酒店','楼盘','小区','商务住宅','门牌地址','购物中心','综合商场')]
  pick=(pref or cand or [None])[0]
  out[c]={"query":kw,"url":r['url'],"captured_at":datetime.now(TZ).isoformat(timespec='seconds'),"pick":pick,"candidates":[(p['name'],p.get('cat_new_name'),p.get('x'),p.get('y')) for p in r['pois'][:6]]}
  print(c,'->',pick and (pick['name'],pick.get('cat_new_name'),pick['x'],pick['y']))
  time.sleep(1.2)
json.dump(out,open('raw/geocode_360.json','w'),ensure_ascii=False,indent=1)
