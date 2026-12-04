"""把 360 地图检索、浦东教育局 2026 对口表、OSM 道路、新闻与第三方汇总页合成为逐小区的生活配套事实与分项分。
不编造：查不到的字段一律为 null，并写明原因。"""
import json, math, re, sys
from datetime import datetime, timezone, timedelta
TZ = timezone(timedelta(hours=8))
NOW = datetime.now(TZ).isoformat(timespec="seconds")
sys.path.insert(0, "scripts")

C = json.load(open("community_coords.json"))
H = json.load(open("raw/harvest_360.json"))
FIX = json.load(open("raw/fixed_points_360.json"))
PRI = json.load(open("raw/pd_primary_2026_caolu.json"))
MID = json.load(open("raw/pd_middle_2026_caolu.json"))
ROADS = json.load(open("raw/osm_roads.json"))
ROADS_AT = open("raw/osm_roads_capture.txt").read().split("\n")[0].strip()
src = open("/tmp/crr/data/listings.js", encoding="utf8").read()
LISTINGS = json.loads(src[src.index("{"):src.rstrip().rstrip(";").rindex("}") + 1])["listings"]

URL_PRI = "https://www.pudong.gov.cn/zwgk/ywjy-jyjzdgz/2026/97/354039.html"
URL_MID = "https://www.pudong.gov.cn/zwgk/ywjy-jyjzdgz/2026/97/354040.html"
AT_SCHOOL = "2026-12-04T08:26:04+08:00"
URL_EBIKE_PILES = ["https://www.ilvda.com/wenzhang/c70567a0-dc61-11ed-a2c7-7fcde809d947", "https://www.ilvda.com/wenzhang/8d2918c0-dcca-11ed-b23e-1d247384fc35"]
AT_EBIKE = "2026-12-04T08:37:00+08:00"
URL_EBIKE_TOWN = "https://cgzf.sh.gov.cn/channel_8/20210928/2fc06e257da44264a8cdf85679370b6e.html"
URL_EBIKE_SURVEY = "http://sh.people.com.cn/n2/2024/0511/c134768-40840659.html"
URL_YUEHONG = "http://www.fangchan.com/prefecture/112/2022-03-17/6910119443704386422.html"
URL_BIKE_2025 = "http://sh.people.com.cn/n2/2025/0705/c134768-41282385.html"
URL_BIKE_2024 = "https://www.thepaper.cn/newsDetail_forward_28446397"
URL_CZ = "https://www.thepaper.cn/newsDetail_forward_33009696"
URL_CHC = "https://ybj.sh.gov.cn/cmsres/40/40601a22ac5c4bd1ac82f03a5f932450/8e4d299f27358b9d7f78499c187b9baf.pdf"
URL_MARKET_EVAL = "https://news.qq.com/rain/a/20231122A09V4000"
AT_WEB = "2026-12-04T08:30:00+08:00"

# 每个小区的门牌弄号：来自 2026 浦东小学/初中地段表里的小区名，或公开检索（见 how）。
LANES = {
 "星颂家园": ["海松路52弄"], "金海华城康平佳苑": ["龚路支路473弄"], "星金家园": ["金晓路289弄"],
 "金钻苑南区": ["海松路398弄", "海松路421弄", "海顺路359弄"], "金钻苑北区": ["海松路398弄", "海松路421弄", "海顺路359弄"],
 "金海华城华康佳苑": ["银峰路676弄"], "金海华城华彩新苑": ["金钻路1313弄"], "金海华城永华苑": ["龚华路35弄"],
 "金海华城华美新苑": ["海容路99弄"], "龚华公寓": ["龚华路406弄"], "银丰苑": ["银峰路549弄"],
 "民风小区": ["川沙路326弄", "民风路660弄"], "丰舍东苑": ["民春路516弄"], "星海家园": ["海容路399弄"],
 "龚路新城": ["龚华路479弄"], "盛世春晓苑": ["民春路501弄"], "佳伟景苑": ["金钻路669弄"],
 "金海华城佳洁景苑": ["霞玉路254弄"], "金群苑南区": ["金钻路398弄"], "金群苑北区": ["金钻路328弄"],
 "海尚东苑": ["金睦路353弄"], "金海华城鸿明佳苑": ["溪平路237弄"], "丰舍西苑": ["民雨路336弄"],
 "中虹家园": ["海鸣路98弄"], "金海华城恒裕嘉园": ["霞玉路436弄"], "星纳家园": ["海纳路129弄"],
 "金海华城鑫达雅苑": ["顾荣路269弄"], "河滨城市花园": ["顾唐路138弄"], "阳光苑民耀路268弄": ["民耀路268弄"],
 "曹路家苑": ["民区路260弄"], "新芳邻": ["民耀路227弄"], "舜峰家苑": ["海鹏路301弄"], "顾锦佳苑": ["顾荣路129弄"],
 "阳光苑民同路176弄": ["民同路176弄"], "阳光苑民耀路98弄": ["民耀路98弄"], "丰怡苑": ["龚华路50弄"],
 "阳光苑民耀路97弄": ["民耀路97弄"], "星晓家园": ["金晓路96弄"], "爱法花园(二期)": ["民雪路918弄", "民耀路423弄"],
 "爱法花园(一期)": ["民雪路918弄", "民耀路423弄"], "金海华城丰硕茗苑": ["龚丰路576弄"], "阳光苑民同路10弄40弄": ["民同路10弄", "民同路40弄"],
 "龚华新村": ["龚华路425弄"], "金海华城悦虹雅苑": ["海鹏路380弄"], "极景易家": ["民区路265弄"],
 "民建新村": ["民耀路358弄"], "金海华城·达诚雅苑": ["海纳路490弄"], "民胜苑": ["民同路290弄", "民同路293弄"],
 "佩玛山丘": ["民春路151弄", "民雪路108弄"], "万科第五园": ["民雷路757弄"], "万科蓝山": ["金海路3333弄"],
}
LANE_NOTE = {
 "河滨城市花园": "门牌顾唐路138弄（公开检索：幸福里/都市圈小区页）；地段表把该弄写作「美地芳邻苑」/「美地芳邻（河滨花园）」。",
 "民建新村": "贝壳写「民建新村」，地段表只有「民耀路358弄 民建小区」，按名称相近推定，未核实。",
 "金钻苑南区": "地段表只写「金钻苑」三个弄号，不分南北区。", "金钻苑北区": "地段表只写「金钻苑」三个弄号，不分南北区。",
 "爱法花园(一期)": "地段表只写「爱法花园」两个弄号，不分一二期。", "爱法花园(二期)": "地段表只写「爱法花园」两个弄号，不分一二期。",
}
# 第三方汇总页（2023 年页面）列出的电动自行车充电桩所在弄号
EBIKE_LANES = {"金睦路353弄", "金钻路669弄", "民耀路97弄", "龚华路479弄", "海容路99弄", "银峰路549弄", "龚华路50弄", "海松路52弄",
  "海鸣路98弄", "银峰路676弄", "金钻路398弄", "龚华路35弄", "顾唐路138弄", "海纳路129弄", "民雪路918弄", "民同路176弄",
  "龚华路425弄", "龚路支路473弄", "海鹏路301弄"}
EBIKE_NAMED = {"金钻苑南区", "金钻苑北区"}  # 页面写「电动自行车充电桩地上2号(金钻苑)」

def hav(x1, y1, x2, y2):
    R = 6371000.0
    p1, p2 = math.radians(y1), math.radians(y2)
    dp = p2 - p1; dl = math.radians(x2 - x1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))

def gcj_to_wgs(x, y):
    a = 6378245.0; ee = 0.00669342162296594323
    def tlat(x, y):
        r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
        r += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
        r += (20.0 * math.sin(y * math.pi) + 40.0 * math.sin(y / 3.0 * math.pi)) * 2.0 / 3.0
        r += (160.0 * math.sin(y / 12.0 * math.pi) + 320 * math.sin(y * math.pi / 30.0)) * 2.0 / 3.0
        return r
    def tlon(x, y):
        r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
        r += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
        r += (20.0 * math.sin(x * math.pi) + 40.0 * math.sin(x / 3.0 * math.pi)) * 2.0 / 3.0
        r += (150.0 * math.sin(x / 12.0 * math.pi) + 300.0 * math.sin(x / 30.0 * math.pi)) * 2.0 / 3.0
        return r
    dlat = tlat(x - 105.0, y - 35.0); dlon = tlon(x - 105.0, y - 35.0)
    rad = y / 180.0 * math.pi; magic = math.sin(rad); magic = 1 - ee * magic * magic; sq = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((a * (1 - ee)) / (magic * sq) * math.pi)
    dlon = (dlon * 180.0) / (a / sq * math.cos(rad) * math.pi)
    return x - dlon, y - dlat

def seg_dist(px, py, ax, ay, bx, by):
    # 局部平面近似（米）
    ky = 111320.0; kx = 111320.0 * math.cos(math.radians(py))
    ax, ay, bx, by, px2, py2 = (ax - px) * kx, (ay - py) * ky, (bx - px) * kx, (by - py) * ky, 0.0, 0.0
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, -(ax * dx + ay * dy) / L))
    cx, cy = ax + t * dx, ay + t * dy
    return math.hypot(cx, cy)

MAJOR = []
for e in ROADS["elements"]:
    t = e.get("tags", {})
    hw = t.get("highway")
    if hw not in ("motorway", "trunk", "primary"):
        continue
    name = t.get("name") or ("未命名" + hw)
    kind = "高速/快速路" if hw in ("motorway", "trunk") else "主干道"
    if t.get("bridge") == "yes" and hw in ("motorway", "trunk"):
        kind = "高架/高速桥段"
    MAJOR.append((name, hw, kind, e.get("geometry") or []))

def nearest_road(x, y, kinds):
    wx, wy = gcj_to_wgs(x, y)
    best = None
    for name, hw, kind, geom in MAJOR:
        if hw not in kinds:
            continue
        for a, b in zip(geom, geom[1:]):
            d = seg_dist(wx, wy, a["lon"], a["lat"], b["lon"], b["lat"])
            if best is None or d < best[0]:
                best = (d, name, kind)
    return best

def pw(v, pts):
    if v is None:
        return None
    if v <= pts[0][0]:
        return float(pts[0][1])
    for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
        if v <= x2:
            return y1 + (v - x1) / (x2 - x1) * (y2 - y1)
    return float(pts[-1][1])

def harvest(pt, kw):
    return H.get("%s,%s|%s" % (pt[0], pt[1], kw))

def near_list(r, limit, maxd, name_filter=None):
    if not r:
        return []
    out = []
    for p in r["pois"]:
        d = p.get("distance")
        if d is None or d > maxd:
            continue
        if name_filter and not name_filter(p):
            continue
        out.append({"name": p["name"], "distance_m": int(d), "type": p.get("cat_new_name") or ""})
    out.sort(key=lambda z: z["distance_m"])
    return out[:limit]

def fixed(name, idx=0):
    p = FIX[name]["pois"][idx]
    return p["x"], p["y"], FIX[name]["url"], FIX[name]["captured_at"]

HEALTH = [  # 社区卫生服务中心/分中心/站（官方名单 + 360 定位）
    ("曹路社区卫生服务中心（龚新路470号）",) + fixed("曹路社区卫生服务中心", 1),
    ("曹路社区卫生服务中心阳光苑分中心（民雪路941号）",) + fixed("民雪路941号", 0),
    ("曹路社区卫生服务中心顾路分中心（顾曹路681号）",) + fixed("曹路社区卫生服务中心", 2),
    ("金晓社区卫生服务站（金晓路65号）",) + fixed("金晓社区卫生服务站", 0),
]
TERTIARY = ("上海长征医院浦东院区（三甲，2026-04-21 起对外开诊）",) + fixed("长征医院浦东院区", 0)
STATIONS = {n: fixed(n + "(地铁站)", 0) for n in ["曹路", "民雷路", "顾唐路"]}

def school_lookup(lanes):
    pri, mid = [], []
    for lane in lanes:
        for row in PRI:
            if len(row) > 5 and row[3] == lane and row[4] == "曹路镇":
                pri.append({"school": row[2], "lane": lane, "name_in_table": row[5], "note": row[6] if len(row) > 6 else ""})
        for row in MID:
            if len(row) > 5 and row[3] == lane and row[4] == "曹路镇":
                mid.append({"school": row[2], "lane": lane, "name_in_table": row[5], "note": row[6] if len(row) > 6 else ""})
    def uniq(xs):
        seen = set(); out = []
        for x in xs:
            if x["school"] in seen:
                continue
            seen.add(x["school"]); out.append(x)
        return out
    return uniq(pri), uniq(mid)

CHAINS = ["盒马", "叮咚", "朴朴", "永辉", "联华", "世纪联华", "华联", "大润发", "家乐福", "奥乐齐", "欧尚", "欧伟多", "百佳", "超盒算"]

def build():
    comms = {}
    for l in LISTINGS:
        comms.setdefault(l["community"], []).append(l)
    out = {}
    for c, ls in sorted(comms.items()):
        co = C.get(c)
        is_apartment = all(l["type_group"] in ("独栋公寓", "自如寓") for l in ls)
        rec = {"community": c, "listing_count": len(ls), "is_apartment_building": is_apartment, "coords": co, "lanes": LANES.get(c), "lane_note": LANE_NOTE.get(c), "facts": {}, "scores": {}, "unknown": {}}
        F, S, U = rec["facts"], rec["scores"], rec["unknown"]
        # 学区（不依赖坐标）
        lanes = LANES.get(c) or []
        if lanes:
            pri, mid = school_lookup(lanes)
            F["school"] = {"primary": pri or None, "middle": mid or None, "source": "浦东新区教育局《2026年浦东新区小学/初中招生地段公示》xlsx", "source_url": [URL_PRI, URL_MID], "captured_at": AT_SCHOOL,
                           "note": "只说明是否在公办对口地段表里、对口哪所；不评价学校好坏。最终以当年招生政策和户籍/居住登记条件为准，租房能否对口入学要另问学校和居委。"}
            if pri and mid and all(m["school"] != "统筹安排" for m in mid):
                S["school"] = 100.0
            elif pri and mid:
                S["school"] = 80.0
            elif pri:
                S["school"] = 70.0
            else:
                S["school"] = None; U["school"] = "门牌 " + "、".join(lanes) + " 在 2026 地段表里没查到曹路镇对口行。"
        else:
            S["school"] = None
            U["school"] = "公寓楼或未查到门牌弄号，无法对照 2026 对口地段表（未核实）。" if is_apartment else "未查到门牌弄号，无法对照 2026 对口地段表（未核实）。"
        # 电动车
        ev = []
        if c in EBIKE_NAMED or any(l in EBIKE_LANES for l in lanes):
            hit = [l for l in lanes if l in EBIKE_LANES]
            ev.append({"level": "小区", "text": "第三方门店汇总页列出本小区门牌内的电动自行车充电桩点位（" + ("、".join(hit) if hit else "金钻苑") + "）。页面为 2023 年整理，现场是否仍在用未核实。", "source_url": URL_EBIKE_PILES, "captured_at": AT_EBIKE})
        if c == "金海华城悦虹雅苑":
            ev.append({"level": "小区", "text": "中房网项目介绍：规划非机动车位 1956 个。", "source_url": URL_YUEHONG, "captured_at": AT_WEB})
        town = {"level": "镇", "text": "曹路镇 2021 年整治飞线充电后，23 个居委公共区域充电设施全覆盖；2024 年镇问卷中 52.73% 的人在小区公共充电桩充电。小区内是否有车棚/禁止上楼细则未逐一核实。", "source_url": [URL_EBIKE_TOWN, URL_EBIKE_SURVEY], "captured_at": AT_WEB}
        F["ebike"] = {"evidence": ev + [town]}
        S["ebike"] = 85.0 if ev else (45.0 if is_apartment else 55.0)
        if not ev:
            U["ebike"] = "没有找到本小区充电棚/非机动车库的点名证据，只有镇级「居委公共充电全覆盖」。" + ("独栋公寓楼是否允许停电动车要问管家。" if is_apartment else "")
        if not co:
            for k in ["food", "cheap", "market", "supermarket", "convenience", "express", "park", "medical", "bike", "noise"]:
                S[k] = None
            U["location"] = "没能定位到这处房源所在楼栋（公寓品牌门店名查不到），周边配套不打分，按中性处理。"
            out[c] = rec
            continue
        pt = (co["x"], co["y"])
        # 餐饮 / 外卖密度
        r_food, r_fast = harvest(pt, "餐厅"), harvest(pt, "快餐")
        if r_food and r_fast:
            F["food"] = {"count_1km": r_food["total"], "nearest": near_list(r_food, 5, 1000), "source": "360地图 餐饮分类，半径 1 km 计数", "source_url": r_food["url"], "captured_at": r_food["captured_at"],
                         "note": "这是地图上收录的堂食/外卖店铺数，用来近似外卖可选范围；不是外卖平台的实时可送商家数。"}
            F["cheap_eats"] = {"count_1km": r_fast["total"], "nearest": near_list(r_fast, 5, 1000), "source": "360地图 快餐小吃分类，半径 1 km", "source_url": r_fast["url"], "captured_at": r_fast["captured_at"],
                               "note": "快餐/小吃类通常客单价低，这里只当作「平价小店」的近似；口味评分来自大众点评等需浏览器登录，未核实。"}
            S["food"] = pw(r_food["total"], [(0, 10), (20, 35), (60, 65), (120, 90), (200, 100)])
            S["cheap"] = pw(r_fast["total"], [(0, 10), (10, 35), (30, 65), (60, 90), (100, 100)])
        # 菜场 / 生鲜
        r_m, r_f = harvest(pt, "菜市场"), harvest(pt, "生鲜")
        mk = near_list(r_m, 3, 1500, lambda p: (p.get("cat_new_name") in ("综合市场", "菜市场", "农贸市场")) or re.search("菜市场|菜场|集贸市场|农贸", p["name"])) + near_list(r_f, 3, 1500, lambda p: re.search("菜|市场|生鲜", p["name"]))
        mk.sort(key=lambda z: z["distance_m"])
        F["market"] = {"nearest": mk[:3], "source": "360地图 菜市场/生鲜分类，半径 1.5 km", "source_url": [r_m and r_m["url"], r_f and r_f["url"]], "captured_at": r_m and r_m["captured_at"],
                       "context": "曹路镇共有 8 个左右标准化菜场（浦东商务委季度测评：金晓市场、海鹏市场、越幸市场、民建集贸市场、浦商菜市场曹路店/顾东店、星港市场等）。", "context_url": URL_MARKET_EVAL}
        S["market"] = (pw(mk[0]["distance_m"], [(300, 100), (600, 85), (1000, 65), (1500, 40)]) if mk else 15.0) if (r_m or r_f) else None
        if (r_m or r_f) and not mk:
            U["market"] = "1.5 km 内 360 地图没有收录菜市场或生鲜店。"
        r_s = harvest(pt, "超市")
        sm = near_list(r_s, 5, 1500, lambda p: p.get("cat_new_name") in ("超市", "超级市场", "购物服务", "综合商场") and not re.search("屈臣氏|化妆|药", p["name"]))
        chains = sorted({ch for p in (r_s["pois"] if r_s else []) for ch in CHAINS if ch in p["name"] and (p.get("distance") or 9e9) <= 1500})
        F["supermarket"] = {"nearest": sm[:3], "chains_within_1500m": chains, "source": "360地图 超市分类，半径 1.5 km（只看最近 10 条）", "source_url": r_s and r_s["url"], "captured_at": r_s and r_s["captured_at"],
                            "note": "盒马/叮咚/朴朴等前置仓不对外标点，是否在配送范围要在 App 里输入地址才知道，这里未核实。"}
        S["supermarket"] = (pw(sm[0]["distance_m"], [(300, 100), (700, 80), (1200, 55), (1500, 40)]) if sm else 20.0) if r_s else None
        # 便利店 / 快递
        r_c, r_e, r_y = harvest(pt, "便利店"), harvest(pt, "快递"), harvest(pt, "驿站")
        F["convenience"] = {"count_500m": r_c and r_c["total"], "nearest": near_list(r_c, 3, 500), "source": "360地图 便利店分类，半径 500 m", "source_url": r_c and r_c["url"], "captured_at": r_c and r_c["captured_at"]}
        S["convenience"] = pw(r_c["total"], [(0, 20), (3, 55), (8, 85), (15, 100)]) if r_c else None
        ex_names = {p["name"] for p in near_list(r_e, 10, 500, lambda p: re.search("快递|驿站|丰巢|邮政|顺丰|中通|圆通|韵达|申通|京东|菜鸟|递", p["name"]))} | {p["name"] for p in near_list(r_y, 10, 500)}
        F["express"] = {"count_500m": len(ex_names), "names": sorted(ex_names)[:6], "source": "360地图 快递/驿站检索，半径 500 m（每类只取最近 10 条）", "source_url": [r_e and r_e["url"], r_y and r_y["url"]], "captured_at": r_e and r_e["captured_at"],
                        "note": "小区里的快递柜常不在地图上，数量偏少。"}
        S["express"] = pw(len(ex_names), [(0, 30), (2, 60), (5, 85), (8, 100)]) if (r_e or r_y) else None
        # 公园
        r_p = harvest(pt, "公园")
        pk = near_list(r_p, 3, 1000)
        F["park"] = {"nearest": pk, "source": "360地图 公园分类，半径 1 km", "source_url": r_p and r_p["url"], "captured_at": r_p and r_p["captured_at"]}
        S["park"] = (pw(pk[0]["distance_m"], [(300, 100), (600, 85), (1000, 65)]) if pk else 35.0) if r_p else None
        # 医疗
        hs = sorted([(hav(pt[0], pt[1], h[1], h[2]), h) for h in HEALTH], key=lambda z: z[0])
        r_w = harvest(pt, "卫生服务站")
        st = near_list(r_w, 2, 1500, lambda p: re.search("社区卫生服务|卫生服务站", p["name"]))
        d_t = hav(pt[0], pt[1], TERTIARY[1], TERTIARY[2])
        F["medical"] = {"community_health": {"name": hs[0][1][0], "distance_m": int(hs[0][0]), "source_url": [URL_CHC, hs[0][1][3]], "captured_at": hs[0][1][4]},
                        "health_station_360": st, "tertiary": {"name": TERTIARY[0], "distance_m": int(d_t), "source_url": [URL_CZ, TERTIARY[3]], "captured_at": TERTIARY[4]},
                        "note": "直线距离，按 360 地图坐标计算，不是步行路程。长征医院浦东院区在 360 地图上仍标「装修中」，开诊时间以澎湃新闻 2026-04-20 报道为准。"}
        d_c = min(hs[0][0], st[0]["distance_m"] if st else 9e9)
        S["medical"] = 0.5 * pw(d_c, [(500, 100), (1000, 80), (2000, 55), (3500, 30)]) + 0.5 * pw(d_t, [(1000, 100), (2000, 80), (4000, 55), (7000, 30)])
        # 共享单车（站点为准）
        ds = sorted([(hav(pt[0], pt[1], v[0], v[1]), k) for k, v in STATIONS.items()])
        d0, sname = ds[0]
        F["bike"] = {"nearest_station": sname, "straight_m": int(d0),
                     "evidence": [
                        {"text": "曹路镇已增投共享单车 3000 辆，划设专用停车区；曹路站 3 号口建共享单车专用停车场，日均停 1000–2000 辆，镇里要求末班车后仍有车可骑。", "source_url": [URL_EBIKE_SURVEY, URL_BIKE_2025], "captured_at": AT_WEB},
                        {"text": "曹路站南侧绿地改作共享单车蓄车池，约可瞬时停放 1000 辆。", "source_url": URL_BIKE_2024, "captured_at": AT_WEB}],
                     "note": "哈啰/美团/青桔各自在小区门口有没有车，要看 App 实时地图，这里没有逐小区核实；只按到最近地铁站的直线距离判断骑车接驳是否合适。"}
        S["bike"] = 90.0 if 500 <= d0 <= 2500 else (75.0 if d0 < 500 else 55.0)
        if sname == "曹路":
            S["bike"] = min(100.0, S["bike"] + 5)
        # 噪音
        nm = nearest_road(pt[0], pt[1], ("motorway", "trunk"))
        np_ = nearest_road(pt[0], pt[1], ("primary",))
        F["noise"] = {"nearest_expressway": nm and {"name": nm[1], "kind": nm[2], "distance_m": int(nm[0])}, "nearest_primary": np_ and {"name": np_[1], "distance_m": int(np_[0])},
                      "source": "OpenStreetMap 道路几何（Overpass），小区坐标由 GCJ-02 换算 WGS-84 后算直线距离", "source_url": "https://overpass-api.de/api/interpreter", "captured_at": ROADS_AT,
                      "note": "只看离高速/快速路和主干道有多远，没有实测分贝；工地信息未核实。"}
        sn = 90.0
        if nm and nm[0] < 150: sn = 35.0
        elif nm and nm[0] < 300: sn = 55.0
        elif nm and nm[0] < 500: sn = 70.0
        if np_ and np_[0] < 60: sn = min(sn, 65.0)
        S["noise"] = sn
        out[c] = rec
    return out

if __name__ == "__main__":
    res = build()
    meta = {"built_at": NOW, "datum": "坐标为 360 地图 GCJ-02；距离为直线距离（米）", "communities": len(res)}
    json.dump({"meta": meta, "communities": res}, open("amenities_by_community.json", "w"), ensure_ascii=False, indent=1)
    print(len(res))
