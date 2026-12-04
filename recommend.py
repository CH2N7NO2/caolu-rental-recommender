#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""曹路镇 / 金海路 2727 号租房推荐命令行。

规则来自 agent-pack/scoring-rubric.md 与 workflow.md：
先硬过滤，再对通勤、性价比、需求匹配、宜居、生活配套（v2 新增）、可签约与租期打 0–100 分并加权。
性价比只在同一平台、同一类型组里比较；同站至少 3 套时优先同站。
不编造房源。网页 js/scoring.js 与本文件使用同一套口径。
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "agent-pack" / "knowledge" / "listings.json"
JS_DATA_PATH = ROOT / "data" / "listings.js"

STATION_SCORE = {"顾唐路": 100.0, "民雷路": 72.0, "曹路": 48.0}
WALK_BREAKS = (
    (400.0, 100.0),
    (800.0, 88.0),
    (1200.0, 72.0),
    (1600.0, 55.0),
    (2000.0, 40.0),
    (2500.0, 25.0),
    (3200.0, 10.0),
)

# 站点来源必须按评分细则的原话解释，不能把推断说成实测。
STATION_SOURCE_TEXT = {
    "ziroom_field": "房源自身列表或详情标注",
    "beike_field": "房源自身列表或详情标注",
    "metro_page": "来自同批贝壳 9 号线站点筛选页的唯一对应",
    "beike_community": "推断自同小区其他贝壳房源的唯一站点",
    "ziroom_community": "推断自同小区在自如列表中的唯一站点（不是本条贝壳实测）",
    "unknown": "未知",
}

# 六项顺序：通勤、性价比、需求匹配、宜居、生活配套、可签约与租期。每行合计 100。
# 说出或勾选了具体生活需求（不做饭、电动车、学区……）时，生活配套再 +8 后归一化。
WEIGHT_TABLE = {
    "default": (27, 23, 20, 12, 10, 8),
    "commute": (35, 20, 16, 11, 10, 8),
    "student": (19, 35, 15, 11, 12, 8),
    "student_commute": (28, 35, 12, 9, 9, 7),
    "family": (22, 15, 30, 13, 12, 8),
    "family_commute": (26, 14, 30, 11, 11, 8),
}

PROFILE_LABEL = {
    "default": "默认（上班、要通勤方便）",
    "commute": "明确偏重近地铁 / 通勤",
    "student": "学生或预算紧",
    "student_commute": "学生或预算紧，同时偏重通勤",
    "family": "三口之家 / 两居",
    "family_commute": "三口之家 / 两居，同时偏重通勤",
}


def clamp(value, low, high):
    return max(low, min(high, value))


def median(values):
    if not values:
        return None
    ordered = sorted(values)
    n = len(ordered)
    mid = n // 2
    if n % 2 == 1:
        return float(ordered[mid])
    return (float(ordered[mid - 1]) + float(ordered[mid])) / 2.0


def fmt_num(value):
    if value is None:
        return ""
    number = float(value)
    if abs(number - round(number)) < 1e-9:
        return str(int(round(number)))
    text = f"{number:.2f}".rstrip("0").rstrip(".")
    return text


def room_count(layout):
    if not layout:
        return None
    matched = re.search(r"(\d+)\s*室", layout)
    if matched:
        return int(matched.group(1))
    matched = re.search(r"(\d+)\s*居", layout)
    if matched:
        return int(matched.group(1))
    return None


def parse_year(value):
    if value is None:
        return None
    matched = re.search(r"(19|20)\d{2}", str(value))
    if not matched:
        return None
    return int(matched.group(0))


def tag_text(listing):
    return " ".join(listing.get("tags") or [])


def rent_mid(listing):
    return (float(listing["rent_low"]) + float(listing["rent_high"])) / 2.0


def blank_need():
    return {
        "text": "",
        "student": False,
        "family": False,
        "tight": False,
        "explicit_commute": False,
        "platform": "全部",
        "brand": None,
        "budget_min": None,
        "budget_max": None,
        "area_mode": None,
        "area_target": None,
        "area_min": None,
        "area_max": None,
        "only_shared": False,
        "only_whole": False,
        "hard_groups": [],
        "prefer_groups": [],
        "stations": [],
        "only_two": False,
        "only_one": False,
        "want_two_bed": False,
        "want_bath": None,
        "want_balcony": None,
        "want_gas": None,
        "want_elevator": None,
        "want_south": None,
        "worker": False,
        "no_cook": False,
        "want_cheap": False,
        "want_ebike": False,
        "want_bike": False,
        "want_school": False,
        "want_market": False,
        "want_hospital": False,
    }


def bad_number(text, start, end):
    """门牌、路名和面积不要被当成租金。空字符串不能算命中。"""
    after = text[end : end + 2]
    before = text[max(0, start - 4) : start]
    first = after[:1]
    if first and first in "号路弄室层站米幢栋":
        return True
    if after.startswith(("平", "㎡", "m2", "m²")):
        return True
    if before.endswith(("路", "金海", "第")):
        return True
    return False


def parse_budget(text):
    ranged = re.search(r"(\d{3,6})\s*[-~—～到至]\s*(\d{3,6})", text)
    if ranged and not bad_number(text, ranged.start(1), ranged.end(1)) and not bad_number(
        text, ranged.start(2), ranged.end(2)
    ):
        after = text[ranged.end() : ranged.end() + 3]
        if not after.startswith(("平", "㎡", "m2", "m²")):
            low, high = int(ranged.group(1)), int(ranged.group(2))
            low, high = min(low, high), max(low, high)
            if high >= 800:
                return float(low), float(high)
    max_patterns = (
        r"(?:预算|租金|不超过|不多于|上限|最高)\s*(\d{3,6})",
        r"(\d{3,6})\s*(?:元|块)?\s*(?:以内|以下|之内|封顶)",
        r"(?:预算|月租)\s*(\d{3,6})\s*(?:元|块)?",
        r"(\d{3,6})\s*(?:元|块)\s*(?:左右|上下|预算)",
    )
    for pattern in max_patterns:
        matched = re.search(pattern, text)
        if matched and not bad_number(text, matched.start(1), matched.end(1)):
            return None, float(matched.group(1))
    for pattern in (
        r"(?:预算|租金|月租)\s*(\d{3,6})\s*(?:元|块)?\s*(?:以上|起)",
        r"(\d{3,6})\s*(?:元|块)\s*以上",
    ):
        matched = re.search(pattern, text)
        if matched and not bad_number(text, matched.start(1), matched.end(1)):
            return float(matched.group(1)), None
    return None, None


def parse_area(text):
    ranged = re.search(
        r"(\d{1,3}(?:\.\d+)?)\s*[-~—～到至]\s*(\d{1,3}(?:\.\d+)?)\s*(?:㎡|m²|m2|平)",
        text,
    )
    if ranged:
        low, high = float(ranged.group(1)), float(ranged.group(2))
        return "range", None, min(low, high), max(low, high)
    atleast = re.search(
        r"(?:至少|不少于|不小于|大于|超过)\s*(\d{1,3}(?:\.\d+)?)\s*(?:㎡|m²|m2|平)",
        text,
    )
    if atleast:
        return "atleast", float(atleast.group(1)), None, None
    atleast = re.search(r"(\d{1,3}(?:\.\d+)?)\s*(?:㎡|m²|m2|平)\s*(?:以上|起)", text)
    if atleast:
        return "atleast", float(atleast.group(1)), None, None
    approx = re.search(
        r"(?:大约|约|左右|大概)?\s*(\d{1,3}(?:\.\d+)?)\s*(?:㎡|m²|m2|平)\s*(?:左右|上下|大约)?",
        text,
    )
    if approx:
        return "approx", float(approx.group(1)), None, None
    approx = re.search(r"面积\s*(?:大约|约|大概|至少)?\s*(\d{1,3}(?:\.\d+)?)", text)
    if approx:
        mode = "atleast" if "至少" in text[max(0, approx.start() - 2) : approx.start() + 2] else "approx"
        return mode, float(approx.group(1)), None, None
    return None, None, None, None


def feature_level(text, pattern):
    if not re.search(pattern, text):
        return None
    for matched in re.finditer(pattern, text):
        prefix = text[max(0, matched.start() - 8) : matched.start()]
        if re.search(r"只要|必须|一定要|一定得", prefix):
            return "hard"
    return "soft"


def parse_text(text):
    need = blank_need()
    raw = (text or "").strip()
    need["text"] = raw
    if not raw:
        return need
    need["student"] = bool(re.search(r"学生|在校", raw)) or bool(re.search(r"上学", raw) and not re.search(r"孩子|小孩|娃|儿子|女儿", raw))
    need["family"] = bool(re.search(r"三口|一家三口|带娃|带孩子|两口之家|夫妻", raw))
    need["tight"] = bool(re.search(r"预算紧|手头紧|省钱|便宜|性价比", raw))
    need["explicit_commute"] = bool(
        re.search(
            r"近地铁|通勤优先|通勤最重要|偏重通勤|离单位近|离学校近|离学院近|越近越好|交通优先|地铁近|步行近|通勤第一",
            raw,
        )
    )
    if re.search(r"(通勤|地铁|交通).{0,6}(最重要|优先)|(最重要|优先).{0,6}(通勤|地铁)", raw):
        need["explicit_commute"] = True
    # 「可以合租 / 整租或合租」表示合租也能接受，不要收成只要整套。
    if re.search(r"不要合租|不想合租|只要整租|只看整租|整套", raw) or (
        re.search(r"整租", raw) and not re.search(r"或合租|合租也行|可以合租|整租或合租|合租或整租", raw)
    ):
        need["only_whole"] = True
    if re.search(r"只要合租|只看合租|只租合租|想合租|找合租|合租优先", raw):
        need["only_shared"] = True
    elif re.search(r"合租", raw) and not re.search(r"可以合租|合租也行|合租亦可|或合租|不要合租|不想合租", raw):
        if not need["only_whole"]:
            need["only_shared"] = True
    if re.search(r"只要心舍|只看心舍|只租心舍", raw):
        need["hard_groups"].append("心舍")
    elif "心舍" in raw:
        need["prefer_groups"].append("心舍")
    if re.search(r"只要自如寓|只看自如寓", raw):
        need["hard_groups"].append("自如寓")
    elif "自如寓" in raw:
        need["prefer_groups"].append("自如寓")
    if re.search(r"只要独栋|只看独栋", raw):
        need["hard_groups"].append("独栋公寓")
    elif "独栋" in raw:
        need["prefer_groups"].append("独栋公寓")
    if "顾唐路" in raw:
        need["stations"].append("顾唐路")
    if "民雷路" in raw:
        need["stations"].append("民雷路")
    if re.search(r"曹路站|曹路地铁", raw):
        need["stations"].append("曹路")
    need["want_two_bed"] = bool(re.search(r"两居|两室|二居|二室|2室|两房", raw))
    need["only_two"] = bool(re.search(r"只要两居|只要两室|只要二居|只要二室|只要2室", raw))
    need["only_one"] = bool(re.search(r"只要一居|只要一室|只要单间", raw))
    need["want_bath"] = feature_level(raw, r"独卫|独立卫生间|独立卫浴|独立厕所")
    need["want_balcony"] = feature_level(raw, r"阳台")
    need["want_gas"] = feature_level(raw, r"燃气")
    need["want_elevator"] = feature_level(raw, r"电梯")
    need["want_south"] = feature_level(raw, r"朝南|南向|朝向南")
    need["worker"] = bool(re.search(r"上班|工作|通勤|打工", raw))
    need["no_cook"] = bool(re.search(r"不做饭|不开火|不会做饭|不想做饭|点外卖|叫外卖|吃外卖|常点外卖", raw))
    need["want_cheap"] = bool(re.search(r"平价|小馆子|小吃|便宜.{0,2}(吃|饭)|吃.{0,2}便宜|好吃", raw))
    need["want_ebike"] = bool(re.search(r"电动车|电瓶车|电驴|电动自行车|小电驴", raw))
    need["want_bike"] = bool(re.search(r"共享单车|骑单车|骑自行车|哈啰|青桔|美团单车", raw))
    need["want_school"] = bool(re.search(r"学区|对口|孩子上学|小孩上学|入学|上小学|读小学|上初中", raw))
    need["want_market"] = bool(re.search(r"菜场|菜市场|买菜|生鲜", raw))
    need["want_hospital"] = bool(re.search(r"医院|看病|就医|带老人|老人", raw))
    if re.search(r"只看自如|只要自如|仅自如", raw):
        need["platform"] = "自如"
    elif re.search(r"只看贝壳|只要贝壳|仅贝壳", raw):
        need["platform"] = "贝壳"
    if re.search(r"只看链家|只要链家", raw):
        need["brand"] = "链家"
        if need["platform"] == "全部":
            need["platform"] = "贝壳"
    elif re.search(r"只看贝壳优选|只要贝壳优选", raw):
        need["brand"] = "贝壳优选"
        need["platform"] = "贝壳"
    budget_min, budget_max = parse_budget(raw)
    need["budget_min"] = budget_min
    need["budget_max"] = budget_max
    mode, target, area_min, area_max = parse_area(raw)
    need["area_mode"] = mode
    need["area_target"] = target
    need["area_min"] = area_min
    need["area_max"] = area_max
    return need


def build_need(
    text="",
    platform=None,
    budget_min=None,
    budget_max=None,
    area_mode=None,
    area_value=None,
    area_value2=None,
):
    """自然语言先解析，表单里写了的数字再覆盖。"""
    need = parse_text(text)
    if platform in ("自如", "贝壳"):
        need["platform"] = platform
    elif not need["platform"]:
        need["platform"] = "全部"
    if budget_max not in (None, ""):
        need["budget_max"] = float(budget_max)
    if budget_min not in (None, ""):
        need["budget_min"] = float(budget_min)
    if area_mode in ("approx", "atleast", "range") and area_value not in (None, ""):
        value = float(area_value)
        need["area_mode"] = area_mode
        if area_mode == "range":
            second = float(area_value2) if area_value2 not in (None, "") else value
            need["area_min"] = min(value, second)
            need["area_max"] = max(value, second)
            need["area_target"] = None
        else:
            need["area_target"] = value
            need["area_min"] = None
            need["area_max"] = None
    return need


def profile_of(need):
    familyish = need["family"] or (need["want_two_bed"] and not need["student"])
    if familyish:
        return "family_commute" if need["explicit_commute"] else "family"
    if need["student"] or need["tight"]:
        return "student_commute" if need["explicit_commute"] else "student"
    if need["explicit_commute"]:
        return "commute"
    return "default"


def normalize_weights(row, need=None):
    raw = list(row)
    if need is not None and life_focus(need):
        raw[4] += LIFE_BOOST
    total = sum(raw)
    keys = ("commute", "value", "fit", "live", "life", "sign")
    return {key: raw[index] / total for index, key in enumerate(keys)}


def walk_score(meters):
    if meters in (None, ""):
        return 40.0
    distance = float(meters)
    if distance <= WALK_BREAKS[0][0]:
        return 100.0
    if distance >= WALK_BREAKS[-1][0]:
        return 10.0
    for index in range(len(WALK_BREAKS) - 1):
        left_d, left_s = WALK_BREAKS[index]
        right_d, right_s = WALK_BREAKS[index + 1]
        if distance <= right_d:
            ratio = (distance - left_d) / (right_d - left_d)
            return left_s + ratio * (right_s - left_s)
    return 10.0


def station_score(name):
    if not name:
        return 28.0
    return STATION_SCORE.get(name, 28.0)


def floor_is_high(floor):
    if not floor:
        return False
    if "高楼层" in floor or "顶层" in floor:
        return True
    matched = re.search(r"(\d+)\s*/\s*(\d+)", floor)
    if not matched:
        return False
    current, total = int(matched.group(1)), int(matched.group(2))
    if total <= 0:
        return False
    if current >= total:
        return True
    return (current / total) >= 0.66


def has_private_bath(listing):
    tags = tag_text(listing)
    if "独立卫生间" in tags or "独立卫生" in tags:
        return True
    layout = listing.get("layout") or ""
    if listing.get("type_group") != "合租" and "0卫" not in layout:
        return True
    return False


def prepare(listings):
    """同伴组用全部 244 套，不用筛完后的子集，避免预算把中位数带偏。"""
    full_units = defaultdict(list)
    station_units = defaultdict(list)
    full_rents = defaultdict(list)
    for listing in listings:
        rent = rent_mid(listing)
        area = float(listing["area_m2"])
        key = (listing["source"], listing["type_group"])
        station = listing.get("nearest_metro") or ""
        full_rents[key].append(rent)
        if area > 0:
            unit = rent / area
            full_units[key].append(unit)
            station_units[(key[0], key[1], station)].append(unit)
    return {
        "unit_median_full": {key: median(values) for key, values in full_units.items()},
        "unit_median_station": {key: median(values) for key, values in station_units.items()},
        "unit_count_full": {key: len(values) for key, values in full_units.items()},
        "unit_count_station": {key: len(values) for key, values in station_units.items()},
        "rent_median": {key: median(values) for key, values in full_rents.items()},
    }


def value_context(listing, indexes):
    station = listing.get("nearest_metro") or ""
    key = (listing["source"], listing["type_group"])
    station_key = (key[0], key[1], station)
    area = float(listing["area_m2"])
    unit = rent_mid(listing) / area if area > 0 else None
    station_n = indexes["unit_count_station"].get(station_key, 0)
    if station_n >= 3 and unit is not None:
        return {
            "unit": unit,
            "median": indexes["unit_median_station"][station_key],
            "n": station_n,
            "fallback": False,
            "station": station,
        }
    return {
        "unit": unit,
        "median": indexes["unit_median_full"].get(key),
        "n": indexes["unit_count_full"].get(key, 0),
        "fallback": True,
        "station": station,
    }


def value_score(context):
    unit = context["unit"]
    mid = context["median"]
    if unit is None or mid is None or mid <= 0:
        return 50.0
    raw = (mid - unit) / mid / 0.25
    return 50.0 + 50.0 * clamp(raw, -1.0, 1.0)


def budget_factor(ratio):
    """未给预算时，租金明显高于同平台同类型中位数就压低需求匹配。"""
    if ratio <= 1.5:
        return 1.0
    if ratio >= 3.0:
        return 0.15
    t = (ratio - 1.5) / 1.5
    return 1.0 - 0.85 * (t ** 0.75)


def type_score(listing, need):
    group = listing["type_group"]
    rooms = room_count(listing.get("layout"))
    whole = group != "合租"
    score = 78.0
    if need["only_shared"] and not need["only_whole"]:
        score = 100.0 if group == "合租" else 20.0
    elif need["only_whole"] and not need["only_shared"]:
        if not whole:
            score = 15.0
        elif need["family"]:
            if rooms is None:
                score = 60.0
            elif rooms >= 2:
                score = 100.0
            else:
                score = 40.0
        elif need["want_two_bed"]:
            if rooms == 2:
                score = 100.0
            elif rooms is not None and rooms > 2:
                score = 78.0
            elif rooms == 1:
                score = 32.0
            else:
                score = 60.0
        else:
            score = 100.0
    elif need["family"]:
        if not whole:
            score = 15.0
        elif rooms is None:
            score = 60.0
        elif rooms >= 2:
            score = 100.0
        else:
            score = 40.0
    elif need["want_two_bed"]:
        if whole and rooms == 2:
            score = 100.0
        elif whole and rooms is not None and rooms > 2:
            score = 78.0
        elif whole and rooms == 1:
            score = 32.0
        elif not whole:
            score = 28.0
        else:
            score = 55.0
    if need["prefer_groups"]:
        if group in need["prefer_groups"]:
            score = 100.0
        else:
            score = min(score, 35.0)
    if need["hard_groups"] and group in need["hard_groups"]:
        score = 100.0
    return score


def area_match_score(listing, need):
    mode = need["area_mode"]
    if not mode:
        return None
    area = float(listing["area_m2"])
    if mode == "approx":
        target = float(need["area_target"])
        if target <= 0:
            return None
        relative = abs(area - target) / target
        return clamp(100.0 - 180.0 * relative, 40.0, 100.0)
    if mode == "atleast":
        target = float(need["area_target"])
        return 100.0 if area >= 0.95 * target else 40.0
    if mode == "range":
        low, high = float(need["area_min"]), float(need["area_max"])
        return 100.0 if low <= area <= high else 40.0
    return None


def feature_adjustment(listing, need):
    tags = tag_text(listing)
    orientation = listing.get("orientation") or ""
    delta = 0.0
    pros = []
    cons = []
    notes = []
    if need["want_balcony"] and "阳台" in tags:
        delta += 8.0
        pros.append("你提到阳台，这套标签里有阳台。")
    if need["want_bath"]:
        if has_private_bath(listing):
            delta += 8.0
            if listing["type_group"] == "合租":
                pros.append("你提到独卫，这套合租标签里有独立卫生间。")
            else:
                pros.append("你提到独卫。这是整套，卫生间属于这套房。")
        elif listing["type_group"] == "合租":
            notes.append("你提到独卫，但这套合租标签里没写独立卫生间，不能当成已经有。")
    if need["want_gas"] and "燃气" in tags:
        delta += 6.0
        pros.append("你提到燃气，标签里有燃气做饭。")
    if need["want_elevator"]:
        if listing.get("elevator") == "有" or "电梯" in tags:
            delta += 8.0
            pros.append("你提到电梯，这条标明有电梯。")
        elif listing.get("elevator") == "无":
            delta -= 12.0
            cons.append("你提到电梯，这条写的是无电梯。")
        else:
            notes.append("你提到电梯，但这条没写有没有电梯，不扣分，也不能当成有。")
    if need["want_south"]:
        if "南" in orientation:
            delta += 6.0
            pros.append("你希望朝南，这套朝向里有南。")
        elif orientation == "北":
            delta -= 10.0
            cons.append("你希望朝南，这套朝北。")
    return delta, pros, cons, notes


# ---------- 生活配套（第 6 项）。数据来自 agent-pack/knowledge/amenities.json（逐小区、带来源和采集时间）。----------
AMENITIES_PATH = ROOT / "agent-pack" / "knowledge" / "amenities.json"
JS_AMENITIES_PATH = ROOT / "data" / "amenities.js"
_AMENITIES = None


def set_amenities(value):
    global _AMENITIES
    _AMENITIES = value


def amenity_data():
    global _AMENITIES
    if _AMENITIES is None and AMENITIES_PATH.exists():
        _AMENITIES = json.loads(AMENITIES_PATH.read_text(encoding="utf-8"))
    return _AMENITIES


def amenity_for(listing):
    data = amenity_data()
    if not data or not data.get("communities"):
        return None
    return data["communities"].get(listing.get("community"))


LIFE_KEYS = ("food", "cheap", "market", "supermarket", "medical", "school", "ebike", "bike", "convenience", "express", "park", "noise")
LIFE_LABEL = {
    "food": "外卖/餐饮密度",
    "cheap": "平价小店",
    "market": "菜场/生鲜",
    "supermarket": "超市",
    "medical": "医疗",
    "school": "学区",
    "ebike": "电动车停放充电",
    "bike": "共享单车接驳",
    "convenience": "便利店",
    "express": "快递",
    "park": "公园绿地",
    "noise": "噪音（离高架/快速路）",
}
LIFE_BASE = {"food": 14, "cheap": 14, "market": 14, "supermarket": 8, "medical": 12, "school": 8, "ebike": 6, "bike": 6, "convenience": 5, "express": 5, "park": 4, "noise": 4}
LIFE_FLAGS = (
    ("no_cook", "不做饭/常点外卖", ("food", "cheap")),
    ("want_cheap", "想要平价小店", ("cheap",)),
    ("want_ebike", "有电动车", ("ebike",)),
    ("want_bike", "骑共享单车", ("bike",)),
    ("want_school", "需要学区", ("school",)),
    ("want_market", "常去菜场", ("market",)),
    ("want_hospital", "要近医院", ("medical",)),
)
LIFE_BOOST = 8
LIFE_OPTION_FLAG = {"不做饭": "no_cook", "平价小店": "want_cheap", "电动车": "want_ebike", "共享单车": "want_bike", "学区": "want_school", "菜场": "want_market", "近医院": "want_hospital"}


def life_focus(need):
    return any(need.get(flag) for flag, _, _ in LIFE_FLAGS)


def _familyish(need):
    return need["family"] or (need["want_two_bed"] and not need["student"])


def life_weights(need):
    w = dict(LIFE_BASE)
    if _familyish(need):
        w["market"] *= 2
        w["school"] *= 2.5
        w["medical"] *= 2
        w["park"] *= 1.5
    elif need["student"] or need["tight"]:
        w["cheap"] *= 2
        w["bike"] *= 2
        w["express"] *= 1.5
    elif need.get("worker"):
        w["food"] *= 1.5
        w["cheap"] *= 1.5
    if need.get("no_cook"):
        w["food"] *= 3
        w["cheap"] *= 2
    if need.get("want_cheap"):
        w["cheap"] *= 3
    if need.get("want_ebike"):
        w["ebike"] *= 4
    if need.get("want_bike"):
        w["bike"] *= 3
    if need.get("want_school"):
        w["school"] *= 4
    if need.get("want_market"):
        w["market"] *= 3
    if need.get("want_hospital"):
        w["medical"] *= 3
    return w


def life_fit_delta(need, subs):
    """需求匹配里的生活配套加减分：明确说出的需求每项 ±6，只按身份推断的每项 ±4，总共不超过 ±15。"""
    total = 0.0
    parts = []

    def apply(keys, cap, label):
        nonlocal total
        vals = [subs[key] for key in keys if subs.get(key) is not None]
        if not vals:
            parts.append({"label": label, "delta": 0, "missing": True})
            return
        avg = sum(vals) / len(vals)
        d = clamp((avg - 60) / 40 * cap, -cap, cap)
        total += d
        parts.append({"label": label, "delta": d, "missing": False})

    for flag, label, keys in LIFE_FLAGS:
        if need.get(flag):
            apply(keys, 6, label)
    if _familyish(need):
        if not need.get("want_market"):
            apply(("market",), 4, "三口之家看菜场")
        if not need.get("want_school"):
            apply(("school",), 4, "三口之家看学区")
        if not need.get("want_hospital"):
            apply(("medical",), 4, "三口之家看医疗")
    elif need["student"] or need["tight"]:
        if not need.get("want_bike"):
            apply(("bike",), 4, "学生看共享单车")
        if not need.get("want_cheap") and not need.get("no_cook"):
            apply(("cheap",), 4, "学生看平价小店")
    elif need.get("worker") and not need.get("no_cook"):
        apply(("food", "cheap"), 4, "上班族看外卖和小店")
    return {"delta": clamp(total, -15, 15), "parts": parts}


def _nearest_text(items, n):
    return "、".join(f"{item['name']}（{item['distance_m']} 米）" for item in (items or [])[:n])


def life_fact_text(key, amen):
    f = amen.get("facts") or {}
    unknown = amen.get("unknown") or {}
    if key == "food" and f.get("food"):
        food = f["food"]
        text = f"1 km 内 360 地图收录餐饮 {food['count_1km']} 家"
        if f.get("cheap_eats"):
            text += f"，其中快餐小吃 {f['cheap_eats']['count_1km']} 家"
        if food.get("nearest"):
            text += "；最近的有 " + _nearest_text(food["nearest"], 2)
        return text + "。"
    if key == "cheap" and f.get("cheap_eats"):
        ce = f["cheap_eats"]
        return f"1 km 内快餐小吃类小店 {ce['count_1km']} 家" + (("，如 " + _nearest_text(ce["nearest"], 3)) if ce.get("nearest") else "") + "（口味评分未核实）。"
    if key == "market" and f.get("market"):
        if f["market"].get("nearest"):
            first = f["market"]["nearest"][0]
            return f"最近的菜场/生鲜：{first['name']}，直线约 {first['distance_m']} 米。"
        return "1.5 km 内地图没有收录菜场或生鲜店。"
    if key == "supermarket" and f.get("supermarket"):
        if f["supermarket"].get("nearest"):
            return "最近的超市：" + _nearest_text(f["supermarket"]["nearest"], 2) + "。"
        return "1.5 km 内地图没有收录超市。"
    if key == "medical" and f.get("medical"):
        m = f["medical"]
        return (
            f"最近的社区卫生服务中心/站：{m['community_health']['name']}，直线约 {m['community_health']['distance_m']} 米；"
            f"三甲的长征医院浦东院区直线约 {m['tertiary']['distance_m']} 米（2026 年 4 月起开诊）。"
        )
    if key == "school":
        school = f.get("school")
        if school and school.get("primary"):
            pri = "、".join(item["school"].replace("上海市浦东新区", "") for item in school["primary"])
            mid = "初中没查到对口行"
            if school.get("middle"):
                names = [item["school"] for item in school["middle"]]
                mid = "初中写的是「统筹安排」，没有固定对口学校" if "统筹安排" in names else "初中对口 " + "、".join(names)
            return "门牌 " + "、".join(amen.get("lanes") or []) + f" 在浦东教育局 2026 地段表里对口 {pri}；{mid}。租房能否就读要另问学校和居委。"
        return "学区未核实：" + (unknown.get("school") or "没查到对口信息")
    if key == "ebike" and f.get("ebike"):
        local = [item for item in f["ebike"]["evidence"] if item["level"] == "小区"]
        if local:
            return " ".join(item["text"] for item in local)
        return "电动车：" + (unknown.get("ebike") or "没查到本小区证据。")
    if key == "bike" and f.get("bike"):
        b = f["bike"]
        d = b["straight_m"]
        tail = "，正好适合骑共享单车接驳" if 500 <= d <= 2500 else ("，走路就到，单车是备选" if d < 500 else "，骑车也要十来分钟")
        return f"到{b['nearest_station']}站直线约 {d} 米{tail}；曹路镇增投了 3000 辆共享单车，曹路站 3 号口有共享单车专用停车场（各家 App 门口有没有车未逐小区核实）。"
    if key == "convenience" and f.get("convenience"):
        return f"500 米内便利店 {f['convenience']['count_500m']} 家。"
    if key == "express" and f.get("express"):
        e = f["express"]
        return f"500 米内地图收录快递点/驿站 {e['count_500m']} 个" + (("（" + "、".join(e["names"][:3]) + "）") if e.get("names") else "") + "。"
    if key == "park" and f.get("park"):
        if f["park"].get("nearest"):
            first = f["park"]["nearest"][0]
            return f"最近的公园/绿地：{first['name']}，约 {first['distance_m']} 米。"
        return "1 km 内地图没有收录公园。"
    if key == "noise" and f.get("noise") and f["noise"].get("nearest_expressway"):
        ex = f["noise"]["nearest_expressway"]
        return f"离{ex['name']}（{ex['kind']}）直线约 {ex['distance_m']} 米" + ("，可能有车流噪音" if ex["distance_m"] < 300 else "") + "（OSM 道路，未实测分贝）。"
    return ""


def life_score(listing, need):
    amen = amenity_for(listing)
    weights = life_weights(need)
    subs = {key: ((amen.get("scores") or {}).get(key) if amen else None) for key in LIFE_KEYS}
    num = sum(weights[key] * subs[key] for key in LIFE_KEYS if subs[key] is not None)
    den = sum(weights[key] for key in LIFE_KEYS if subs[key] is not None)
    score = num / den if den > 0 else 50.0
    pros, cons, notes = [], [], []
    if not amen:
        notes.append("这个小区没有生活配套数据，这一项按 50 分中性处理。")
        return {"score": score, "subs": subs, "weights": weights, "pros": pros, "cons": cons, "notes": notes, "fit": {"delta": 0, "parts": []}}
    explicit = set()
    for flag, _, keys in LIFE_FLAGS:
        if need.get(flag):
            explicit.update(keys)
    if _familyish(need):
        explicit.add("school")
    order = sorted(LIFE_KEYS, key=lambda key: (-weights[key], LIFE_KEYS.index(key)))
    unknown = amen.get("unknown") or {}
    for key in order:
        value = subs[key]
        if value is None:
            if key in explicit:
                if key == "school":
                    cons.append(life_fact_text("school", amen))
                elif unknown.get("location"):
                    cons.append(LIFE_LABEL[key] + "：" + unknown["location"])
                else:
                    cons.append(LIFE_LABEL[key] + "：未核实。")
            continue
        text = life_fact_text(key, amen)
        if not text:
            continue
        if value >= 70 and len(pros) < 4:
            pros.append(text)
        elif value <= 45 and len(cons) < 3:
            cons.append(text)
        elif key in explicit:
            if value >= 58 and len(pros) < 4:
                pros.append(text)
            elif len(cons) < 3:
                cons.append(text)
    if unknown.get("location"):
        notes.append(unknown["location"])
    coords = amen.get("coords")
    if coords and coords.get("confidence") == "approx":
        notes.append("小区位置是近似定位：" + coords["how"] + "。周边配套数字仅供参考。")
    notes.append("生活配套口径：360 地图 POI 计数（半径 0.5–1.5 km，直线距离，2026-12-04 采集）、浦东教育局 2026 地段表、OpenStreetMap 道路、政府/媒体报道。不是外卖平台实时商家数，也没有大众点评评分。")
    fit = life_fit_delta(need, subs)
    return {"score": score, "subs": subs, "weights": weights, "pros": pros, "cons": cons, "notes": notes, "fit": fit}


def fit_score(listing, need, indexes, life=None):
    base_type = type_score(listing, need)
    area_score = area_match_score(listing, need)
    delta, pros, cons, notes = feature_adjustment(listing, need)
    if area_score is None:
        base = base_type
    else:
        base = 0.6 * base_type + 0.4 * area_score
    life_delta = life["fit"]["delta"] if life else 0.0
    base = clamp(base + delta + life_delta, 0.0, 100.0)
    factor = 1.0
    ratio = None
    if need["budget_min"] is None and need["budget_max"] is None:
        key = (listing["source"], listing["type_group"])
        mid = indexes["rent_median"].get(key)
        if mid:
            ratio = rent_mid(listing) / mid
            factor = budget_factor(ratio)
            base = clamp(base * factor, 0.0, 100.0)
    return {
        "score": base,
        "type_score": base_type,
        "area_score": area_score,
        "factor": factor,
        "rent_ratio": ratio,
        "life_delta": life_delta,
        "pros": pros,
        "cons": cons,
        "notes": notes,
    }


def livability(listing):
    score = 50.0
    pros = []
    cons = []
    tags = tag_text(listing)
    furnishing = listing.get("furnishing") or ""
    orientation = listing.get("orientation") or ""
    rooms = room_count(listing.get("layout"))
    if "独立卫生间" in tags or "独立卫生" in tags:
        score += 8.0
        pros.append("标签里有独立卫生间。")
    if "阳台" in tags:
        score += 8.0
        pros.append("带阳台。")
    if "干湿分离" in tags:
        score += 6.0
        pros.append("干湿分离。")
    if "全明" in tags or "南北通透" in tags:
        score += 8.0
        pros.append("全明或南北通透。")
    if "精装" in tags or "精装" in furnishing:
        score += 6.0
        pros.append("精装。")
    year = parse_year(listing.get("year_built"))
    if year is not None:
        if year >= 2018:
            score += 8.0
            pros.append(f"建成年份 {year}，相对较新。")
        elif year >= 2008:
            score += 5.0
            pros.append(f"建成年份 {year}。")
        elif year >= 2000:
            score += 2.0
    if "南" in orientation:
        score += 3.0
        pros.append("朝南。这个片区朝南很常见，只算小幅优点。")
    if listing.get("elevator") == "有":
        score += 6.0
        pros.append("有电梯。")
    area = float(listing.get("area_m2") or 0)
    if listing.get("type_group") == "合租" and rooms == 6:
        score -= 15.0
        cons.append("6 室合租，室友多。")
    elif listing.get("type_group") == "合租" and rooms is not None and rooms >= 5:
        cons.append(f"{rooms} 室合租，室友比较多。")
    if listing.get("type_group") == "合租" and 0 < area < 8:
        score -= 12.0
        cons.append(f"合租面积只有 {fmt_num(area)} ㎡，小于 8 ㎡。")
    elif listing.get("type_group") == "合租" and 0 < area < 15:
        cons.append(f"合租展示面积 {fmt_num(area)} ㎡，空间偏小。")
    if orientation == "北":
        score -= 8.0
        cons.append("朝北。")
    if listing.get("elevator") == "无":
        floor = listing.get("floor") or ""
        if floor_is_high(floor):
            score -= 10.0
            cons.append(f"没有电梯，而且楼层偏高（{floor}）。")
        else:
            cons.append("没有电梯。")
    return clamp(score, 0.0, 100.0), pros, cons


def sign_score(listing):
    tags = listing.get("tags") or []
    blob = " ".join(tags)
    if listing["source"] == "自如":
        if any("最多签至2026/12" in tag for tag in tags):
            return 25.0, [], ["标签写着最多签到 2026 年 12 月，租期很短，更像过渡，这项记 25 分。"], []
        move = listing.get("move_in") or ""
        status = listing.get("availability_status") or ""
        if "随时入住" in move:
            return 95.0, ["写了随时入住。"], [], []
        if status == "可签约":
            return 90.0, ["自如状态是可签约。"], [], []
        if status == "转租/可签约":
            return 70.0, [], ["状态是转租/可签约，能签，但要接上当前租约。"], []
        if status == "可预订":
            return 62.0, [], ["状态是可预订，还不是马上可签约。"], []
        return 60.0, [], [], ["自如没有写明可签约、转租或可预订。"]
    score = 58.0
    bits = []
    status = listing.get("availability_status") or ""
    if "随时看房" in status or "随时看房" in blob:
        score += 8.0
        bits.append("随时看房")
    if "押一付一" in blob:
        score += 8.0
        bits.append("押一付一")
    if "新上" in blob:
        score += 6.0
        bits.append("新上")
    if "官方核验" in blob:
        score += 6.0
        bits.append("官方核验")
    score = min(95.0, score)
    if bits:
        prose = "、".join(bits)
        pros = [f"看房或付款标签：{prose}。"]
    else:
        pros = []
    notes = [
        "贝壳列表没有和自如对等的「可签约」字段。这里从大约 58 分起，只按随时看房、押一付一、新上、官方核验加减。不能因为没有「可签约」三个字，就说它不如自如可签。"
    ]
    return score, pros, [], notes


def commute_parts(listing):
    station = listing.get("nearest_metro") or ""
    source = listing.get("station_source") or "unknown"
    source_text = STATION_SOURCE_TEXT.get(source, source)
    meters = listing.get("metro_distance_m")
    has_meters = meters not in (None, "")
    station_points = station_score(station)
    walk_points = walk_score(meters if has_meters else None)
    score = 0.6 * station_points + 0.4 * walk_points
    pros, cons, notes = [], [], []
    if not station:
        cons.append("没有标注地铁站，不能把这套说成靠近金海路 2727 号。")
    elif station == "顾唐路":
        pros.append(
            "地铁是顾唐路站，通勤优先级最高。公开指引是 9 号线顾唐路站 1 号口出站向东约 100 米到金海路 2727 号（另有说明写约 250 米）。"
        )
    elif station == "民雷路":
        pros.append("地铁是民雷路站，在顾唐路东侧 1 站，大约 3 分钟，仍算方便，但不如顾唐路近。")
    elif station == "曹路":
        cons.append("地铁是曹路站，在顾唐路东侧大约 2 站、约 5 分钟，通勤优先级低于顾唐路和民雷路。")
    if source in ("ziroom_field", "beike_field"):
        notes.append(f"站点来源：{source_text}。")
    elif source == "unknown":
        notes.append("站点来源：未知。")
    else:
        cons.append(f"站点来源要按原话理解：{source_text}。不能把推断说成这条房源的实测。")
    if has_meters:
        notes.append(f"步行约 {fmt_num(meters)} 米。这是到车站的距离，不是到金海路 2727 号门口的距离。")
        if float(meters) >= 2000:
            cons.append(f"走到地铁站大约 {fmt_num(meters)} 米，偏远。")
        elif float(meters) <= 400:
            pros.append(f"走到地铁站大约 {fmt_num(meters)} 米，比较近。")
    else:
        notes.append("没有步行米数，步行分按 40 计。不编造，也不借用同小区其他房源的米数。")
    return score, pros, cons, notes


def value_parts(listing, context):
    pros, cons, notes = [], [], []
    station = context["station"] or "未知"
    if context["fallback"]:
        group = f"同平台同类型（{listing['source']}·{listing['type_group']}，同站不足 3 套，已退回全组，n={context['n']}）"
    else:
        group = f"同平台同类型同站点（{listing['source']}·{listing['type_group']}·{station}，n={context['n']}）"
    unit = context["unit"]
    mid = context["median"]
    if unit is None or mid is None:
        notes.append("缺少面积或租金，性价比记 50，不和其他房源硬比。")
        return pros, cons, notes
    score = value_score(context)
    sentence = (
        f"展示单价约 {fmt_num(unit)} 元/㎡，{group}的中位单价约 {fmt_num(mid)} 元/㎡。"
        "只在这一组里比较，不能和另一家平台、也不能和另一种面积口径直接说谁更便宜。"
    )
    if score >= 68:
        pros.append("性价比：" + sentence)
    elif score <= 38:
        cons.append("性价比：" + sentence)
    else:
        notes.append("性价比：" + sentence)
    return pros, cons, notes


def price_line(listing):
    tags = tag_text(listing)
    if listing.get("is_range_price"):
        money = (
            f"{listing.get('rent_display')} 元/月"
            f"（区间价；筛选用下限 {fmt_num(listing['rent_low'])}，打分用中值 {fmt_num(rent_mid(listing))}，介绍仍写区间）"
        )
    else:
        money = f"{listing.get('rent_display')} 元/月"
    if listing["source"] == "自如":
        return money + "。自如季付价，服务费另计"
    extra = "。贝壳展示月租"
    if "押一付一" in tags:
        extra += "；标签含押一付一"
    return money + extra


def area_line(listing):
    area = fmt_num(listing.get("area_m2"))
    kind = (listing.get("area_type") or "").strip()
    if kind:
        return f"{area} ㎡（{kind}）"
    if listing["source"] == "自如" and listing["type_group"] == "合租":
        return f"{area} ㎡（这条没单列面积口径。自如合租多为使用面积，空着的字段不当成已经核实）"
    if listing["source"] == "自如":
        return f"{area} ㎡（这条没单列面积口径。自如整租多为建筑面积，空着的字段不当成已经核实）"
    return f"{area} ㎡（面积口径未标注）"


def capture_line(listing):
    raw = listing.get("capture_time") or ""
    matched = re.match(r"(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})", raw)
    if matched:
        return f"{matched.group(1)} {matched.group(2)}（北京时间）"
    return raw or "未标注"


def explain(listing, parts):
    pros = []
    cons = []
    notes = []
    pros += parts["commute_pros"]
    cons += parts["commute_cons"]
    notes += parts["commute_notes"]
    pros += parts["value_pros"]
    cons += parts["value_cons"]
    notes += parts["value_notes"]
    fit = parts["fit"]
    pros += fit["pros"]
    cons += fit["cons"]
    notes += fit["notes"]
    if fit["rent_ratio"] is not None and fit["factor"] < 0.98:
        cons.append(
            f"没有填写预算，而这套月租大约是同平台同类型中位数的 {fit['rent_ratio']:.1f} 倍，"
            "需求匹配被压低，避免特别贵的房子只因为靠近地铁就排到最前。"
        )
    if listing["type_group"] != "合租" and room_count(listing.get("layout")) is not None:
        rooms = room_count(listing.get("layout"))
        if parts["need"]["family"] and rooms >= 2:
            pros.append(f"整套 {rooms} 室，符合三口之家要整套、至少两室。")
    pros += parts["live_pros"]
    cons += parts["live_cons"]
    pros += parts["sign_pros"]
    cons += parts["sign_cons"]
    notes += parts["sign_notes"]
    # 已经有更具体的「朝北」句子时，去掉单独的短句。
    if any(item != "朝北。" and "朝北" in item for item in cons):
        cons = [item for item in cons if item != "朝北。"]
    deduped_pros = []
    for item in pros:
        if item not in deduped_pros:
            deduped_pros.append(item)
    deduped_cons = []
    for item in cons:
        if item not in deduped_cons:
            deduped_cons.append(item)
    if not deduped_pros:
        deduped_pros.append("没有单列的突出优点。请看五项分数，并打开原链接核对。")
    if not deduped_cons:
        deduped_cons.append("页面信息里没有写明明显硬伤。价格和是否还在租仍会变。")
    return deduped_pros[:5], deduped_cons[:5], notes


def passes_area(listing, need):
    area = float(listing["area_m2"])
    mode = need["area_mode"]
    if mode == "approx":
        target = float(need["area_target"])
        return target * 0.75 <= area <= target * 1.35
    if mode == "atleast":
        return area >= float(need["area_target"]) * 0.95
    if mode == "range":
        return float(need["area_min"]) <= area <= float(need["area_max"])
    return True


def filter_listings(listings, need):
    steps = []
    current = list(listings)

    def apply(name, predicate, hint):
        nonlocal current
        nxt = [item for item in current if predicate(item)]
        steps.append({"name": name, "before": len(current), "after": len(nxt), "hint": hint})
        current = nxt

    if need["platform"] in ("自如", "贝壳"):
        apply(
            "platform",
            lambda item: item["source"] == need["platform"],
            "平台限制把房源筛空了，可以改成「全部」。",
        )
    if need["brand"]:
        apply(
            "brand",
            lambda item: need["brand"] in (item.get("brand") or ""),
            "品牌限制把房源筛空了。",
        )
    if need["budget_max"] is not None:
        apply(
            "budget",
            lambda item: float(item["rent_low"]) <= float(need["budget_max"]),
            "预算上限把房源筛空了。区间价用下限判断是否超支。",
        )
    if need["budget_min"] is not None:
        apply(
            "budget",
            lambda item: float(item["rent_high"]) >= float(need["budget_min"]),
            "预算下限把房源筛空了。",
        )
    if need["area_mode"]:
        apply("area", lambda item: passes_area(item, need), "面积条件把房源筛空了，可以放宽大约或至少。")
    if need["only_shared"] and not need["only_whole"]:
        apply("type", lambda item: item["type_group"] == "合租", "只要合租，把其他类型筛掉了。")
    if need["only_whole"] and not need["only_shared"]:
        apply("type", lambda item: item["type_group"] != "合租", "只要整套，合租被筛掉了。")
    if need["hard_groups"]:
        apply(
            "type",
            lambda item: item["type_group"] in need["hard_groups"],
            "点名的类型（心舍 / 自如寓 / 独栋）没有剩下的房源。",
        )
    if need["family"]:
        apply(
            "type",
            lambda item: item["type_group"] != "合租" and (room_count(item.get("layout")) or 0) >= 2,
            "三口之家要整套且至少两室，这个条件把房源筛空了。",
        )
    if need["only_two"]:
        apply(
            "type",
            lambda item: item["type_group"] != "合租" and room_count(item.get("layout")) == 2,
            "只要两室整套，没有剩下的房源。",
        )
    if need["only_one"] and not need["only_shared"]:
        apply(
            "type",
            lambda item: item["type_group"] != "合租" and room_count(item.get("layout")) == 1,
            "只要一室整套，没有剩下的房源。",
        )
    if need["stations"]:
        apply(
            "station",
            lambda item: (item.get("nearest_metro") or "") in need["stations"],
            "指定地铁站后没有房源。没标站点的不会被算作该站。",
        )
    if need["want_bath"] == "hard":
        apply("feature", has_private_bath, "只要独卫把房源筛空了。合租必须标签写了独立卫生间。")
    if need["want_balcony"] == "hard":
        apply("feature", lambda item: "阳台" in tag_text(item), "只要阳台把房源筛空了。")
    if need["want_gas"] == "hard":
        apply("feature", lambda item: "燃气" in tag_text(item), "只要燃气把房源筛空了。")
    if need["want_elevator"] == "hard":
        apply(
            "feature",
            lambda item: item.get("elevator") == "有" or "电梯" in tag_text(item),
            "只要电梯把房源筛空了。没写电梯的贝壳房源不会被当成有电梯。",
        )
    if need["want_south"] == "hard":
        apply("feature", lambda item: "南" in (item.get("orientation") or ""), "只要朝南把房源筛空了。")
    return current, steps


def score_listing(listing, need, indexes, weights):
    commute, commute_pros, commute_cons, commute_notes = commute_parts(listing)
    context = value_context(listing, indexes)
    value = value_score(context)
    value_pros, value_cons, value_notes = value_parts(listing, context)
    life = life_score(listing, need)
    fit = fit_score(listing, need, indexes, life)
    live, live_pros, live_cons = livability(listing)
    sign, sign_pros, sign_cons, sign_notes = sign_score(listing)
    total = (
        weights["commute"] * commute
        + weights["value"] * value
        + weights["fit"] * fit["score"]
        + weights["live"] * live
        + weights["life"] * life["score"]
        + weights["sign"] * sign
    )
    parts = {
        "need": need,
        "commute_pros": commute_pros,
        "commute_cons": commute_cons,
        "commute_notes": commute_notes,
        "value_pros": value_pros,
        "value_cons": value_cons,
        "value_notes": value_notes,
        "fit": fit,
        "live_pros": live_pros,
        "live_cons": live_cons,
        "sign_pros": sign_pros,
        "sign_cons": sign_cons,
        "sign_notes": sign_notes,
    }
    pros, cons, notes = explain(listing, parts)
    return {
        "scores": {
            "commute": commute,
            "value": value,
            "fit": fit["score"],
            "live": live,
            "life": life["score"],
            "sign": sign,
            "total": total,
        },
        "life_subs": life["subs"],
        "life_pros": life["pros"],
        "life_cons": life["cons"],
        "life_notes": life["notes"],
        "life_fit": life["fit"],
        "value_group": {
            "fallback": context["fallback"],
            "n": context["n"],
            "median_unit": context["median"],
            "unit": context["unit"],
            "station": context["station"],
        },
        "pros": pros,
        "cons": cons,
        "notes": notes,
        "price_line": price_line(listing),
        "area_line": area_line(listing),
        "capture_line": capture_line(listing),
    }


def describe_need(need, profile):
    bits = [PROFILE_LABEL[profile]]
    if need["platform"] in ("自如", "贝壳"):
        bits.append(f"只看{need['platform']}")
    if need["brand"]:
        bits.append(f"品牌含{need['brand']}")
    if need["budget_max"] is not None and need["budget_min"] is not None:
        bits.append(f"预算 {fmt_num(need['budget_min'])}–{fmt_num(need['budget_max'])} 元")
    elif need["budget_max"] is not None:
        bits.append(f"预算上限 {fmt_num(need['budget_max'])} 元")
    elif need["budget_min"] is not None:
        bits.append(f"预算下限 {fmt_num(need['budget_min'])} 元")
    else:
        bits.append("未设预算（过贵的会在需求匹配里降权）")
    if need["area_mode"] == "approx":
        bits.append(f"面积大约 {fmt_num(need['area_target'])} ㎡（保留 75%–135%）")
    elif need["area_mode"] == "atleast":
        bits.append(f"面积至少 {fmt_num(need['area_target'])} ㎡（低于目标 95% 的去掉）")
    elif need["area_mode"] == "range":
        bits.append(f"面积 {fmt_num(need['area_min'])}–{fmt_num(need['area_max'])} ㎡")
    if need["only_shared"] and not need["only_whole"]:
        bits.append("只要合租")
    if need["only_whole"] and not need["only_shared"]:
        bits.append("只要整套")
    if need["family"]:
        bits.append("三口之家：整套且至少两室")
    elif need["want_two_bed"]:
        bits.append("偏向两居")
    if need["hard_groups"]:
        bits.append("只要" + "、".join(need["hard_groups"]))
    elif need["prefer_groups"]:
        bits.append("点名" + "、".join(need["prefer_groups"]))
    if need["stations"]:
        bits.append("地铁站：" + "或".join(need["stations"]))
    hard_features = []
    soft_features = []
    for label, key in (
        ("独卫", "want_bath"),
        ("阳台", "want_balcony"),
        ("燃气", "want_gas"),
        ("电梯", "want_elevator"),
        ("朝南", "want_south"),
    ):
        level = need[key]
        if level == "hard":
            hard_features.append(label)
        elif level == "soft":
            soft_features.append(label)
    if hard_features:
        bits.append("硬性要" + "、".join(hard_features))
    if soft_features:
        bits.append("提到" + "、".join(soft_features))
    life_bits = [label for flag, label, _ in LIFE_FLAGS if need.get(flag)]
    if life_bits:
        bits.append("生活需求：" + "、".join(life_bits) + f"（生活配套权重 +{LIFE_BOOST} 后归一化，并在需求匹配里加减分）")
    return "；".join(bits)


def recommend(listings, need, top_n=5):
    profile = profile_of(need)
    weights = normalize_weights(WEIGHT_TABLE[profile], need)
    filtered, steps = filter_listings(listings, need)
    indexes = prepare(listings)
    scored = []
    for listing in filtered:
        detail = score_listing(listing, need, indexes, weights)
        detail["listing"] = listing
        scored.append(detail)
    scored.sort(key=lambda item: (-item["scores"]["total"], float(item["listing"]["rent_low"]), item["listing"]["listing_id"]))
    for index, item in enumerate(scored, start=1):
        item["rank"] = index
    alternatives = []
    if not need["only_shared"]:
        head = scored[:5]
        if head and all(item["listing"]["type_group"] == "合租" for item in head):
            head_ids = {item["listing"]["listing_id"] for item in head}
            for item in scored:
                if item["listing"]["listing_id"] in head_ids:
                    continue
                if item["listing"]["type_group"] != "合租":
                    alternatives.append(item)
                if len(alternatives) == 2:
                    break
    empty_hint = ""
    if not scored:
        for step in reversed(steps):
            if step["after"] == 0:
                empty_hint = step["hint"]
                break
        if not empty_hint:
            empty_hint = "没有同时满足这些条件的房源。可以放宽预算、面积或类型。"
    return {
        "need": need,
        "profile": profile,
        "profile_label": PROFILE_LABEL[profile],
        "weights": weights,
        "summary": describe_need(need, profile),
        "steps": steps,
        "matched_count": len(scored),
        "results": scored,
        "top": scored[:top_n],
        "table": scored[:15],
        "alternatives": alternatives,
        "empty_hint": empty_hint,
    }


def load_data(path=None):
    path = Path(path) if path else DATA_PATH
    return json.loads(path.read_text(encoding="utf-8"))


def format_weights(weights):
    names = (
        ("commute", "通勤"),
        ("value", "性价比"),
        ("fit", "需求匹配"),
        ("live", "宜居"),
        ("life", "生活配套"),
        ("sign", "可签约与租期"),
    )
    return " · ".join(f"{label} {weights[key] * 100:.1f}%" for key, label in names)


def print_card(item, heading):
    listing = item["listing"]
    scores = item["scores"]
    print(heading)
    print(
        f"  {listing['source']} · {listing.get('brand') or ''} · {listing['type_group']} · 编号 {listing['listing_id']}"
    )
    print(f"  {listing.get('community') or ''} · {listing.get('title') or ''}")
    print(f"  {listing.get('layout') or ''} · {listing.get('floor') or '楼层未写'} · 朝向 {listing.get('orientation') or '未写'}")
    print(f"  租金：{item['price_line']}")
    print(f"  面积：{item['area_line']}")
    station = listing.get("nearest_metro") or "未知"
    print(f"  地铁：{station} · 来源 {STATION_SOURCE_TEXT.get(listing.get('station_source'), '')}")
    print(f"  采集：{item['capture_line']}")
    print(
        "  分数："
        f"综合 {scores['total']:.1f} · 通勤 {scores['commute']:.1f} · 性价比 {scores['value']:.1f} · "
        f"需求匹配 {scores['fit']:.1f} · 宜居 {scores['live']:.1f} · 生活配套 {scores['life']:.1f} · 可签约与租期 {scores['sign']:.1f}"
    )
    print("  好在哪：")
    for line in item["pros"]:
        print(f"    - {line}")
    print("  不足在哪：")
    for line in item["cons"]:
        print(f"    - {line}")
    print("  生活上好在哪：")
    for line in item.get("life_pros") or ["没有特别突出的生活配套。"]:
        print(f"    - {line}")
    print("  生活上不足在哪：")
    for line in item.get("life_cons") or ["没查到明显短板（只看能核实的几项）。"]:
        print(f"    - {line}")
    print(f"  原始链接：{listing['listing_url']}")
    print()


def print_report(data, result):
    meta = data.get("meta") or {}
    print("曹路对照 · 金海路 2727 号租房推荐（课程作业）")
    print(meta.get("workplace") or "上海市浦东新区曹路镇金海路2727号（上海杉达学院）")
    print("只看曹路镇和地铁 9 号线东段，不是全上海。房源来自自如和贝壳，仅供课程，禁止商用。")
    print(f"理解成：{result['summary']}")
    print(f"权重：{format_weights(result['weights'])}")
    print(f"硬过滤后 {result['matched_count']} 套 / 库内 {len(data['listings'])} 套。")
    if result["empty_hint"]:
        print(result["empty_hint"])
        print("已知缺口：贝壳不是页面宣称总量的完整抓取；链家独立网站未采集；9 号线金海路站在贝壳筛选里是 0 套。")
        return
    print("自如是季付价、服务费另计；贝壳是展示月租。不要把两家单价直接比成谁更便宜。")
    print()
    for item in result["top"]:
        print_card(item, f"#{item['rank']}  综合 {item['scores']['total']:.1f}")
    if result["alternatives"]:
        print("前几名都是合租，而你没有说只要合租。下面补 1–2 套同样通过硬过滤的整套，作为备选：")
        print()
        for item in result["alternatives"]:
            print_card(item, f"整套备选  原排名 #{item['rank']}  综合 {item['scores']['total']:.1f}")
    print("前 15 名简表")
    print("排名  综合  平台  类型  小区  租金下限  面积  地铁  编号")
    for item in result["table"]:
        listing = item["listing"]
        print(
            f"{item['rank']:>3}  {item['scores']['total']:5.1f}  {listing['source']}  {listing['type_group']}  "
            f"{listing.get('community') or ''}  {fmt_num(listing['rent_low'])}  {fmt_num(listing['area_m2'])}㎡  "
            f"{listing.get('nearest_metro') or '未知'}  {listing['listing_id']}"
        )
    urls = meta.get("urls") or {}
    print()
    print("采集：自如 2026-12-02 23:39–23:53；贝壳 2026-12-03 00:41–00:55（北京时间）。签约前打开原链接核对。")
    if urls.get("ziroom_search"):
        print(f"自如搜曹路：{urls['ziroom_search']}")
    if urls.get("beike_caolu"):
        print(f"贝壳曹路列表：{urls['beike_caolu']}")
    if urls.get("shanghai_gov_guide"):
        print(f"学校交通公开指引：{urls['shanghai_gov_guide']}")


def run_check():
    data = load_data()
    listings = data["listings"]
    errors = []

    def expect(condition, message):
        if not condition:
            errors.append(message)

    expect(len(listings) == 244, f"应为 244 套，实际 {len(listings)}")
    expect(sum(1 for item in listings if item["source"] == "自如") == 81, "自如应为 81")
    expect(sum(1 for item in listings if item["source"] == "贝壳") == 163, "贝壳应为 163")
    js_raw = JS_DATA_PATH.read_text(encoding="utf-8")
    expect(js_raw.startswith("window.CAOLU_DATA = "), "网页数据文件前缀不对")
    js_data = json.loads(js_raw[len("window.CAOLU_DATA = ") :].strip().rstrip(";"))
    expect([item["listing_id"] for item in js_data["listings"]] == [item["listing_id"] for item in listings], "网页数据与 JSON 不一致")
    expect(abs(walk_score(400) - 100) < 1e-9, "400 米步行分")
    expect(abs(walk_score(800) - 88) < 1e-9, "800 米步行分")
    expect(abs(walk_score(1285) - 68.3875) < 1e-6, "1285 米步行分")
    expect(walk_score(None) == 40, "无米数步行分应为 40")
    expect(station_score("") == 28, "未知站点分")
    by_id = {item["listing_id"]: item for item in listings}
    sample = by_id["809374106"]
    commute, _, _, _ = commute_parts(sample)
    expect(abs(commute - 87.355) < 1e-6, f"阳光苑通勤分 {commute}")
    river = by_id["SH2230562936705777664"]
    river_commute, _, _, _ = commute_parts(river)
    expect(abs(river_commute - 100) < 1e-9, "河滨通勤分应为 100")
    indexes = prepare(listings)
    sample_group = value_context(sample, indexes)
    expect(sample_group["fallback"] is False and sample_group["n"] == 7, "阳光苑应在自如合租顾唐路组")
    sign, _, sign_cons, _ = sign_score(by_id["808061998"])
    expect(sign == 25 and sign_cons, "短租期应记 25")
    # 同组中位那一套性价比应接近 50。取自如合租顾唐路组里最接近中位的单价。
    peers = [
        item
        for item in listings
        if item["source"] == "自如" and item["type_group"] == "合租" and item.get("nearest_metro") == "顾唐路"
    ]
    mid = sample_group["median"]
    closest = min(peers, key=lambda item: abs(rent_mid(item) / float(item["area_m2"]) - mid))
    closest_score = value_score(value_context(closest, indexes))
    expect(abs(closest_score - 50) < 1.0, f"接近中位的性价比应约 50，实际 {closest_score}")
    # 同伴组不能跨平台。
    for listing in listings:
        context = value_context(listing, indexes)
        expect(context["n"] >= 1, "同伴组为空")
    need = build_need("三口之家，整租两居，预算8000")
    result = recommend(listings, need)
    expect(need["budget_max"] == 8000, f"预算 8000 应被读出，实际 {need['budget_max']}")
    expect(result["matched_count"] > 0, "三口之家不应为空")
    expect(all(float(item["listing"]["rent_low"]) <= 8000 for item in result["results"]), "三口之家预算应硬过滤")
    expect(
        all(item["listing"]["type_group"] != "合租" and (room_count(item["listing"].get("layout")) or 0) >= 2 for item in result["results"]),
        "三口之家必须整套两室及以上",
    )
    cheap = recommend(listings, build_need("预算2000以内，合租"))
    expect(all(float(item["listing"]["rent_low"]) <= 2000 for item in cheap["results"]), "预算上限应硬过滤")
    expect(all(item["listing"]["type_group"] == "合租" for item in cheap["results"]), "合租硬过滤")
    gutang = recommend(listings, build_need("近顾唐路"))
    expect(all(item["listing"].get("nearest_metro") == "顾唐路" for item in gutang["results"]), "点名顾唐路是硬条件")
    campus = build_need("单位在金海路2727号上班")
    expect(campus["budget_max"] is None, "门牌 2727 不能被当成预算")
    expect(profile_of(campus) == "default", "只说上班应走默认权重")
    student = build_need("学生，预算紧，可以合租，预算3000以内")
    expect(profile_of(student) == "student", "学生应走预算权重")
    expect(student["only_shared"] is False, "可以合租不是只要合租")
    expect(student["budget_max"] == 3000, "学生预算 3000")
    plain = build_need("上班族，希望通勤方便")
    expect(profile_of(plain) == "default", "只说通勤方便仍是默认权重，不是 0.38 那一档")
    focused = build_need("上班族，近地铁，通勤最重要")
    expect(profile_of(focused) == "commute", "明确通勤应提高通勤权重")
    weights = normalize_weights(WEIGHT_TABLE["student_commute"])
    expect(abs(sum(weights.values()) - 1) < 1e-9, "权重应归一化")
    default = recommend(listings, build_need(""))
    top_rents = [float(item["listing"]["rent_low"]) for item in default["top"]]
    expect(max(top_rents) < 12000, f"默认前 5 不应被高租金大平层占据：{top_rents}")
    explained = score_listing(sample, build_need("上班族，希望通勤方便"), indexes, normalize_weights(WEIGHT_TABLE["default"]))
    blob = " ".join(explained["pros"] + explained["cons"] + explained["notes"])
    expect("顾唐路" in blob and "季付" in explained["price_line"] and "使用面积" in explained["area_line"], "阳光苑解释缺字段")
    expect("1285" in blob and "朝北" in blob and "电梯" in blob, "阳光苑应写到距离、朝北、电梯")
    river_explained = score_listing(river, build_need(""), indexes, normalize_weights(WEIGHT_TABLE["default"]))
    river_blob = " ".join(river_explained["pros"] + river_explained["cons"] + river_explained["notes"])
    expect("358" in river_blob and "展示月租" in river_explained["price_line"], "河滨解释缺距离或价格口径")
    expect("不能因为没有「可签约」" in river_blob, "贝壳不能被说成不如自如可签")
    # v2：生活配套
    amen = amenity_data()
    expect(amen is not None and len(amen["communities"]) == len({item["community"] for item in listings}), "每个小区都应有一条生活配套记录（含未核实）")
    js_amen = JS_AMENITIES_PATH.read_text(encoding="utf-8")
    expect(js_amen.startswith("window.CAOLU_AMENITIES = "), "网页配套数据前缀不对")
    expect(json.loads(js_amen[len("window.CAOLU_AMENITIES = "):].strip().rstrip(";")) == amen, "网页配套数据与 JSON 不一致")
    for name, rec in amen["communities"].items():
        for key in LIFE_KEYS:
            value = rec["scores"].get(key)
            expect(value is None or 0 <= value <= 100, f"{name} {key} 分越界")
        for key, fact in (rec.get("facts") or {}).items():
            if key in ("school", "ebike", "bike"):
                continue
            parts = [fact[k] for k in ("community_health", "tertiary") if isinstance(fact.get(k), dict)] if key == "medical" else [fact]
            for part in parts:
                expect(bool(part.get("source_url")) and bool(part.get("captured_at")), f"{name} {key} 缺来源或采集时间")
    for profile, row in WEIGHT_TABLE.items():
        expect(sum(row) == 100, f"{profile} 权重合计应为 100")
    expect(abs(normalize_weights(WEIGHT_TABLE["student"])["value"] - 0.35) < 1e-9, "学生性价比仍为 35%")
    expect(abs(normalize_weights(WEIGHT_TABLE["family"])["fit"] - 0.30) < 1e-9, "三口之家需求匹配仍为 30%")
    no_cook = build_need("上班族，不做饭，常点外卖")
    expect(no_cook["no_cook"] and life_focus(no_cook), "不做饭应读成生活需求")
    expect(abs(normalize_weights(WEIGHT_TABLE["default"], no_cook)["life"] - 18 / 108) < 1e-9, "生活需求应让生活配套权重 +8")
    kid = build_need("三口之家，孩子上学要学区")
    expect(kid["family"] and not kid["student"] and kid["want_school"], "孩子上学不能被当成学生")
    if errors:
        print("自检失败：")
        for message in errors:
            print(" - " + message)
        return 1
    print(f"自检通过：{len(listings)} 套，示例通勤分与硬过滤符合评分细则。")
    print("默认前 5：")
    for item in default["top"]:
        listing = item["listing"]
        print(
            f"  {item['scores']['total']:.1f} {listing['source']} {listing['type_group']} "
            f"{listing['community']} {listing['rent_low']} {listing.get('nearest_metro')} {listing['listing_id']}"
        )
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="曹路镇金海路 2727 号附近租房推荐（读取仓库里的 244 套真实房源）")
    parser.add_argument("--need", default="", help="自然语言需求，例如：上班族，预算5000，整租，近顾唐路")
    parser.add_argument("--budget", type=float, default=None, help="预算上限（元/月）。区间价用下限比较")
    parser.add_argument("--budget-min", type=float, default=None, help="预算下限（元/月）")
    parser.add_argument("--area", type=float, default=None, help="目标面积（㎡），按「大约」处理，保留 75%%–135%%")
    parser.add_argument("--area-min", type=float, default=None, help="至少这么多㎡（达到目标的 95%% 才保留）")
    parser.add_argument("--area-max", type=float, default=None, help="与 --area-min 合用，表示面积区间")
    parser.add_argument("--platform", default=None, choices=["全部", "自如", "贝壳"], help="平台。默认全部；需求文本里的「只看自如/贝壳」也会生效")
    parser.add_argument("--top", type=int, default=5, help="详细解释前几名，默认 5")
    parser.add_argument("--life", default="", help="生活习惯，逗号分隔：不做饭,平价小店,电动车,共享单车,学区,菜场,近医院（不筛房源，只调生活配套权重）")
    parser.add_argument("--json", action="store_true", help="输出 JSON（排名、编号和六项分数），供测试对照网页")
    parser.add_argument("--check", action="store_true", help="检查 244 套数据和评分口径，不打印推荐")
    args = parser.parse_args(argv)
    if args.check:
        return run_check()
    if args.area_max is not None or (args.area_min is not None and args.area is None):
        area_mode = "range" if args.area_max is not None else "atleast"
        area_value = args.area_min if args.area_min is not None else args.area
        area_value2 = args.area_max
    elif args.area is not None:
        area_mode, area_value, area_value2 = "approx", args.area, None
    else:
        area_mode, area_value, area_value2 = None, None, None
    data = load_data()
    need = build_need(
        text=args.need,
        platform=args.platform,
        budget_min=args.budget_min,
        budget_max=args.budget,
        area_mode=area_mode,
        area_value=area_value,
        area_value2=area_value2,
    )
    for item in [x.strip() for x in re.split(r"[,，、]", args.life or "") if x.strip()]:
        flag = LIFE_OPTION_FLAG.get(item)
        if not flag:
            parser.error(f"--life 不认识「{item}」，可选：{'、'.join(LIFE_OPTION_FLAG)}")
        need[flag] = True
    result = recommend(data["listings"], need, top_n=max(1, args.top))
    if args.json:
        rows = [
            {"rank": item["rank"], "listing_id": item["listing"]["listing_id"], "scores": item["scores"], "life_subs": item["life_subs"]}
            for item in result["results"]
        ]
        print(json.dumps({"profile": result["profile"], "weights": result["weights"], "matched_count": result["matched_count"], "results": rows}, ensure_ascii=False))
        return 0
    print_report(data, result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
