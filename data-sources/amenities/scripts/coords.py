"""每个小区的坐标（360 地图 GCJ-02）。来源与置信度逐条写明。"""
import json
g=json.load(open('raw/geocode_360.json'))
MANUAL={
 "超煜公寓":(121.670198,31.272845,"360地图「超煜公寓」川沙路809号","high"),
 "超煜共享社区":(121.670198,31.272845,"近似：按同品牌超煜公寓川沙路809号定位（标题写川沙路店）","approx"),
 "魔方公寓":(121.658322,31.26536,"360地图「魔方公寓」金海路2668弄（标题写顾唐路店、地铁80米）","high"),
 "民建新村":(121.65407,31.26875,"近似：2026小学地段表「民耀路358弄 民建小区」，360地图该弄号定位","approx"),
 "浦东佩玛自如寓":(121.658853,31.273176,"近似：按佩玛山丘小区定位（同名片区，自如标注顾唐路838米）","approx"),
 "轩椰社区":(121.66783,31.26648,"近似：标题写春耘路店，按360地图春耘路道路点定位","approx"),
 "浦峻澜庭":None,"静雅公寓":None,"轩椰公寓":None,"顾锦佳苑":None,
}
def coords():
  out={}
  for c,v in g.items():
    if c in MANUAL:
      m=MANUAL[c]
      out[c]=None if m is None else {"x":m[0],"y":m[1],"how":m[2],"confidence":m[3],"source_url":v["url"],"captured_at":v["captured_at"]}
    elif v["pick"]:
      p=v["pick"]; out[c]={"x":p["x"],"y":p["y"],"how":"360地图检索「%s」→ %s（%s）"%(v["query"],p["name"],p.get("cat_new_name") or ""),"confidence":"high" if p.get("cat_new_name") in ("小区/楼盘/住宅区","门牌地址","住宿服务","酒店","商务住宅") else "medium","source_url":v["url"],"captured_at":v["captured_at"]}
    else: out[c]=None
  return out
if __name__=="__main__":
  c=coords(); print(sum(1 for v in c.values() if v), len(c))
  json.dump(c,open('community_coords.json','w'),ensure_ascii=False,indent=1)
