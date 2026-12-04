import urllib.parse,urllib.request,re,json,sys,time
UA="Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"
def q(keyword,x=None,y=None,rng=None,label="x"):
  parts=["keyword="+urllib.parse.quote(keyword)]
  if x is not None: parts.append("center="+urllib.parse.quote(f"{label}$${x},{y}"))
  parts.append("cityname="+urllib.parse.quote("上海市"))
  if rng: parts.append(f"range={rng}")
  url="https://m.map.360.cn/m/search/list/"+"&".join(parts)
  req=urllib.request.Request(url,headers={"User-Agent":UA})
  s=urllib.request.urlopen(req,timeout=30).read().decode('utf8','ignore')
  m=re.search(r'"totalcount":(\d+)',s); total=int(m.group(1)) if m else None
  i=s.find('"poi":[')
  pois=[]
  if i>=0:
    dec=json.JSONDecoder(); arr,_=dec.raw_decode(s[i+6:])
    for p in arr: pois.append({k:p.get(k) for k in ["name","x","y","distance","type","address","cat_new_name","pguid"]})
  return {"url":url,"total":total,"pois":pois,"parse":(re.search(r'"query_parse":\{.*?"keyword":"([^"]*)"',s).group(1) if re.search(r'"query_parse":\{.*?"keyword":"([^"]*)"',s) else None)}
if __name__=="__main__":
  x,y=121.667418,31.279234
  for kw,r in [("餐厅",500),("快餐",1000),("菜市场",1500),("超市",1000),("便利店",500),("菜鸟驿站",500),("快递",500),("电动车充电",500),("共享单车",500),("医院",3000),("公园",1000),("金海华城华康佳苑",None)]:
    res=q(kw,x,y,r) if r else q(kw)
    print(kw,r,res["total"],res["parse"],[(p["name"],p["distance"],p["cat_new_name"]) for p in res["pois"][:5]]); time.sleep(1.5)
