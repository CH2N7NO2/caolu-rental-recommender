/* 曹路对照的打分逻辑。和仓库根目录 recommend.py 使用同一套口径。
   先硬过滤，再按 agent-pack/scoring-rubric.md 计算五项 0–100 分。
   性价比只在同一平台、同一类型组内比较；同站至少 3 套时优先同站。 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.CaoluScore = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  const STATION_SCORE = { 顾唐路: 100, 民雷路: 72, 曹路: 48 };
  const WALK_BREAKS = [
    [400, 100],
    [800, 88],
    [1200, 72],
    [1600, 55],
    [2000, 40],
    [2500, 25],
    [3200, 10],
  ];
  const STATION_SOURCE_TEXT = {
    ziroom_field: "房源自身列表或详情标注",
    beike_field: "房源自身列表或详情标注",
    metro_page: "来自同批贝壳 9 号线站点筛选页的唯一对应",
    beike_community: "推断自同小区其他贝壳房源的唯一站点",
    ziroom_community: "推断自同小区在自如列表中的唯一站点（不是本条贝壳实测）",
    unknown: "未知",
  };
  const WEIGHT_TABLE = {
    default: [0.3, 0.25, 0.22, 0.13, 0.1],
    commute: [0.38, 0.22, 0.18, 0.12, 0.1],
    student: [0.22, 0.35, 0.18, 0.15, 0.1],
    student_commute: [0.3, 0.35, 0.18, 0.15, 0.1],
    family: [0.25, 0.17, 0.3, 0.18, 0.1],
    family_commute: [0.28, 0.17, 0.3, 0.18, 0.1],
  };
  const PROFILE_LABEL = {
    default: "默认（上班、要通勤方便）",
    commute: "明确偏重近地铁 / 通勤",
    student: "学生或预算紧",
    student_commute: "学生或预算紧，同时偏重通勤",
    family: "三口之家 / 两居",
    family_commute: "三口之家 / 两居，同时偏重通勤",
  };

  function clamp(value, low, high) {
    return Math.max(low, Math.min(high, value));
  }

  function missing(value) {
    return value === null || value === undefined || value === "";
  }

  function median(values) {
    if (!values.length) return null;
    const ordered = values.slice().sort(function (a, b) {
      return a - b;
    });
    const n = ordered.length;
    const mid = Math.floor(n / 2);
    if (n % 2 === 1) return Number(ordered[mid]);
    return (Number(ordered[mid - 1]) + Number(ordered[mid])) / 2;
  }

  function fmtNum(value) {
    if (missing(value)) return "";
    const number = Number(value);
    if (Math.abs(number - Math.round(number)) < 1e-9) return String(Math.round(number));
    return number.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  }

  function roomCount(layout) {
    if (!layout) return null;
    let matched = String(layout).match(/(\d+)\s*室/);
    if (matched) return parseInt(matched[1], 10);
    matched = String(layout).match(/(\d+)\s*居/);
    if (matched) return parseInt(matched[1], 10);
    return null;
  }

  function parseYear(value) {
    if (missing(value)) return null;
    const matched = String(value).match(/(19|20)\d{2}/);
    return matched ? parseInt(matched[0], 10) : null;
  }

  function tagText(listing) {
    return (listing.tags || []).join(" ");
  }

  function rentMid(listing) {
    return (Number(listing.rent_low) + Number(listing.rent_high)) / 2;
  }

  function blankNeed() {
    return {
      text: "",
      student: false,
      family: false,
      tight: false,
      explicit_commute: false,
      platform: "全部",
      brand: null,
      budget_min: null,
      budget_max: null,
      area_mode: null,
      area_target: null,
      area_min: null,
      area_max: null,
      only_shared: false,
      only_whole: false,
      hard_groups: [],
      prefer_groups: [],
      stations: [],
      only_two: false,
      only_one: false,
      want_two_bed: false,
      want_bath: null,
      want_balcony: null,
      want_gas: null,
      want_elevator: null,
      want_south: null,
    };
  }

  function badNumber(text, start, end) {
    const after = text.slice(end, end + 2);
    const before = text.slice(Math.max(0, start - 4), start);
    const first = after.slice(0, 1);
    if (first && "号路弄室层站米幢栋".indexOf(first) !== -1) return true;
    if (after.startsWith("平") || after.startsWith("㎡") || after.startsWith("m2") || after.startsWith("m²")) return true;
    if (before.endsWith("路") || before.endsWith("金海") || before.endsWith("第")) return true;
    return false;
  }

  function parseBudget(text) {
    const ranged = text.match(/(\d{3,6})\s*[-~—～到至]\s*(\d{3,6})/);
    if (ranged) {
      const start1 = ranged.index + ranged[0].indexOf(ranged[1]);
      const start2 = ranged.index + ranged[0].lastIndexOf(ranged[2]);
      if (!badNumber(text, start1, start1 + ranged[1].length) && !badNumber(text, start2, start2 + ranged[2].length)) {
        const after = text.slice(ranged.index + ranged[0].length, ranged.index + ranged[0].length + 3);
        if (!(after.startsWith("平") || after.startsWith("㎡") || after.startsWith("m2") || after.startsWith("m²"))) {
          let low = parseInt(ranged[1], 10);
          let high = parseInt(ranged[2], 10);
          if (low > high) {
            const swap = low;
            low = high;
            high = swap;
          }
          if (high >= 800) return [low, high];
        }
      }
    }
    const maxPatterns = [
      /(?:预算|租金|不超过|不多于|上限|最高)\s*(\d{3,6})/,
      /(\d{3,6})\s*(?:元|块)?\s*(?:以内|以下|之内|封顶)/,
      /(?:预算|月租)\s*(\d{3,6})\s*(?:元|块)?/,
      /(\d{3,6})\s*(?:元|块)\s*(?:左右|上下|预算)/,
    ];
    for (let i = 0; i < maxPatterns.length; i += 1) {
      const matched = text.match(maxPatterns[i]);
      if (!matched) continue;
      const start = matched.index + matched[0].indexOf(matched[1]);
      if (!badNumber(text, start, start + matched[1].length)) return [null, parseFloat(matched[1])];
    }
    const minPatterns = [
      /(?:预算|租金|月租)\s*(\d{3,6})\s*(?:元|块)?\s*(?:以上|起)/,
      /(\d{3,6})\s*(?:元|块)\s*以上/,
    ];
    for (let i = 0; i < minPatterns.length; i += 1) {
      const matched = text.match(minPatterns[i]);
      if (!matched) continue;
      const start = matched.index + matched[0].indexOf(matched[1]);
      if (!badNumber(text, start, start + matched[1].length)) return [parseFloat(matched[1]), null];
    }
    return [null, null];
  }

  function parseArea(text) {
    let matched = text.match(/(\d{1,3}(?:\.\d+)?)\s*[-~—～到至]\s*(\d{1,3}(?:\.\d+)?)\s*(?:㎡|m²|m2|平)/);
    if (matched) {
      const low = parseFloat(matched[1]);
      const high = parseFloat(matched[2]);
      return { mode: "range", target: null, areaMin: Math.min(low, high), areaMax: Math.max(low, high) };
    }
    matched = text.match(/(?:至少|不少于|不小于|大于|超过)\s*(\d{1,3}(?:\.\d+)?)\s*(?:㎡|m²|m2|平)/);
    if (matched) return { mode: "atleast", target: parseFloat(matched[1]), areaMin: null, areaMax: null };
    matched = text.match(/(\d{1,3}(?:\.\d+)?)\s*(?:㎡|m²|m2|平)\s*(?:以上|起)/);
    if (matched) return { mode: "atleast", target: parseFloat(matched[1]), areaMin: null, areaMax: null };
    matched = text.match(/(?:大约|约|左右|大概)?\s*(\d{1,3}(?:\.\d+)?)\s*(?:㎡|m²|m2|平)\s*(?:左右|上下|大约)?/);
    if (matched) return { mode: "approx", target: parseFloat(matched[1]), areaMin: null, areaMax: null };
    matched = text.match(/面积\s*(?:大约|约|大概|至少)?\s*(\d{1,3}(?:\.\d+)?)/);
    if (matched) {
      const around = text.slice(Math.max(0, matched.index - 2), matched.index + 2);
      const mode = around.indexOf("至少") !== -1 ? "atleast" : "approx";
      return { mode: mode, target: parseFloat(matched[1]), areaMin: null, areaMax: null };
    }
    return { mode: null, target: null, areaMin: null, areaMax: null };
  }

  function featureLevel(text, pattern) {
    const finder = new RegExp(pattern, "g");
    if (!new RegExp(pattern).test(text)) return null;
    let matched;
    while ((matched = finder.exec(text))) {
      const prefix = text.slice(Math.max(0, matched.index - 8), matched.index);
      if (/只要|必须|一定要|一定得/.test(prefix)) return "hard";
    }
    return "soft";
  }

  function parseText(text) {
    const need = blankNeed();
    const raw = (text || "").trim();
    need.text = raw;
    if (!raw) return need;
    need.student = /学生|上学|在校/.test(raw);
    need.family = /三口|一家三口|带娃|带孩子|两口之家|夫妻/.test(raw);
    need.tight = /预算紧|手头紧|省钱|便宜|性价比/.test(raw);
    need.explicit_commute = /近地铁|通勤优先|通勤最重要|偏重通勤|离单位近|离学校近|离学院近|越近越好|交通优先|地铁近|步行近|通勤第一/.test(raw);
    if (/(通勤|地铁|交通).{0,6}(最重要|优先)|(最重要|优先).{0,6}(通勤|地铁)/.test(raw)) need.explicit_commute = true;
    if (/不要合租|不想合租|只要整租|只看整租|整套/.test(raw) || (/整租/.test(raw) && !/或合租|合租也行|可以合租|整租或合租|合租或整租/.test(raw))) {
      need.only_whole = true;
    }
    if (/只要合租|只看合租|只租合租|想合租|找合租|合租优先/.test(raw)) need.only_shared = true;
    else if (/合租/.test(raw) && !/可以合租|合租也行|合租亦可|或合租|不要合租|不想合租/.test(raw) && !need.only_whole) need.only_shared = true;
    if (/只要心舍|只看心舍|只租心舍/.test(raw)) need.hard_groups.push("心舍");
    else if (raw.indexOf("心舍") !== -1) need.prefer_groups.push("心舍");
    if (/只要自如寓|只看自如寓/.test(raw)) need.hard_groups.push("自如寓");
    else if (raw.indexOf("自如寓") !== -1) need.prefer_groups.push("自如寓");
    if (/只要独栋|只看独栋/.test(raw)) need.hard_groups.push("独栋公寓");
    else if (raw.indexOf("独栋") !== -1) need.prefer_groups.push("独栋公寓");
    if (raw.indexOf("顾唐路") !== -1) need.stations.push("顾唐路");
    if (raw.indexOf("民雷路") !== -1) need.stations.push("民雷路");
    if (/曹路站|曹路地铁/.test(raw)) need.stations.push("曹路");
    need.want_two_bed = /两居|两室|二居|二室|2室|两房/.test(raw);
    need.only_two = /只要两居|只要两室|只要二居|只要二室|只要2室/.test(raw);
    need.only_one = /只要一居|只要一室|只要单间/.test(raw);
    need.want_bath = featureLevel(raw, "独卫|独立卫生间|独立卫浴|独立厕所");
    need.want_balcony = featureLevel(raw, "阳台");
    need.want_gas = featureLevel(raw, "燃气");
    need.want_elevator = featureLevel(raw, "电梯");
    need.want_south = featureLevel(raw, "朝南|南向|朝向南");
    if (/只看自如|只要自如|仅自如/.test(raw)) need.platform = "自如";
    else if (/只看贝壳|只要贝壳|仅贝壳/.test(raw)) need.platform = "贝壳";
    if (/只看链家|只要链家/.test(raw)) {
      need.brand = "链家";
      if (need.platform === "全部") need.platform = "贝壳";
    } else if (/只看贝壳优选|只要贝壳优选/.test(raw)) {
      need.brand = "贝壳优选";
      need.platform = "贝壳";
    }
    const budget = parseBudget(raw);
    need.budget_min = budget[0];
    need.budget_max = budget[1];
    const area = parseArea(raw);
    need.area_mode = area.mode;
    need.area_target = area.target;
    need.area_min = area.areaMin;
    need.area_max = area.areaMax;
    return need;
  }

  function filled(value) {
    return value !== null && value !== undefined && value !== "";
  }

  function buildNeed(options) {
    const opts = typeof options === "string" ? { text: options } : options || {};
    const need = parseText(opts.text || "");
    if (opts.platform === "自如" || opts.platform === "贝壳") need.platform = opts.platform;
    else if (!need.platform) need.platform = "全部";
    if (filled(opts.budgetMax)) need.budget_max = Number(opts.budgetMax);
    if (filled(opts.budget_max)) need.budget_max = Number(opts.budget_max);
    if (filled(opts.budgetMin)) need.budget_min = Number(opts.budgetMin);
    if (filled(opts.budget_min)) need.budget_min = Number(opts.budget_min);
    const areaMode = opts.areaMode || opts.area_mode;
    const areaValue = opts.areaValue !== undefined ? opts.areaValue : opts.area_value;
    const areaValue2 = opts.areaValue2 !== undefined ? opts.areaValue2 : opts.area_value2;
    if ((areaMode === "approx" || areaMode === "atleast" || areaMode === "range") && filled(areaValue)) {
      const value = Number(areaValue);
      need.area_mode = areaMode;
      if (areaMode === "range") {
        const second = filled(areaValue2) ? Number(areaValue2) : value;
        need.area_min = Math.min(value, second);
        need.area_max = Math.max(value, second);
        need.area_target = null;
      } else {
        need.area_target = value;
        need.area_min = null;
        need.area_max = null;
      }
    }
    return need;
  }

  function profileOf(need) {
    const familyish = need.family || (need.want_two_bed && !need.student);
    if (familyish) return need.explicit_commute ? "family_commute" : "family";
    if (need.student || need.tight) return need.explicit_commute ? "student_commute" : "student";
    if (need.explicit_commute) return "commute";
    return "default";
  }

  function normalizeWeights(triple) {
    const total = triple[0] + triple[1] + triple[2] + triple[3] + triple[4];
    return {
      commute: triple[0] / total,
      value: triple[1] / total,
      fit: triple[2] / total,
      live: triple[3] / total,
      sign: triple[4] / total,
    };
  }

  function walkScore(meters) {
    if (missing(meters)) return 40;
    const distance = Number(meters);
    if (distance <= WALK_BREAKS[0][0]) return 100;
    if (distance >= WALK_BREAKS[WALK_BREAKS.length - 1][0]) return 10;
    for (let index = 0; index < WALK_BREAKS.length - 1; index += 1) {
      const leftD = WALK_BREAKS[index][0];
      const leftS = WALK_BREAKS[index][1];
      const rightD = WALK_BREAKS[index + 1][0];
      const rightS = WALK_BREAKS[index + 1][1];
      if (distance <= rightD) {
        const ratio = (distance - leftD) / (rightD - leftD);
        return leftS + ratio * (rightS - leftS);
      }
    }
    return 10;
  }

  function stationScore(name) {
    if (!name) return 28;
    return Object.prototype.hasOwnProperty.call(STATION_SCORE, name) ? STATION_SCORE[name] : 28;
  }

  function floorIsHigh(floor) {
    if (!floor) return false;
    if (floor.indexOf("高楼层") !== -1 || floor.indexOf("顶层") !== -1) return true;
    const matched = String(floor).match(/(\d+)\s*\/\s*(\d+)/);
    if (!matched) return false;
    const current = parseInt(matched[1], 10);
    const total = parseInt(matched[2], 10);
    if (total <= 0) return false;
    if (current >= total) return true;
    return current / total >= 0.66;
  }

  function hasPrivateBath(listing) {
    const tags = tagText(listing);
    if (tags.indexOf("独立卫生间") !== -1 || tags.indexOf("独立卫生") !== -1) return true;
    const layout = listing.layout || "";
    if (listing.type_group !== "合租" && layout.indexOf("0卫") === -1) return true;
    return false;
  }

  function fullKey(listing) {
    return listing.source + "\0" + listing.type_group;
  }

  function stationKey(listing) {
    return fullKey(listing) + "\0" + (listing.nearest_metro || "");
  }

  function prepare(listings) {
    const fullUnits = {};
    const stationUnits = {};
    const fullRents = {};
    listings.forEach(function (listing) {
      const rent = rentMid(listing);
      const area = Number(listing.area_m2);
      const key = fullKey(listing);
      const skey = stationKey(listing);
      if (!fullRents[key]) fullRents[key] = [];
      fullRents[key].push(rent);
      if (area > 0) {
        const unit = rent / area;
        if (!fullUnits[key]) fullUnits[key] = [];
        if (!stationUnits[skey]) stationUnits[skey] = [];
        fullUnits[key].push(unit);
        stationUnits[skey].push(unit);
      }
    });
    function mapMedian(groups) {
      const out = {};
      Object.keys(groups).forEach(function (key) {
        out[key] = median(groups[key]);
      });
      return out;
    }
    function mapCount(groups) {
      const out = {};
      Object.keys(groups).forEach(function (key) {
        out[key] = groups[key].length;
      });
      return out;
    }
    return {
      unitMedianFull: mapMedian(fullUnits),
      unitMedianStation: mapMedian(stationUnits),
      unitCountFull: mapCount(fullUnits),
      unitCountStation: mapCount(stationUnits),
      rentMedian: mapMedian(fullRents),
    };
  }

  function valueContext(listing, indexes) {
    const station = listing.nearest_metro || "";
    const key = fullKey(listing);
    const skey = stationKey(listing);
    const area = Number(listing.area_m2);
    const unit = area > 0 ? rentMid(listing) / area : null;
    const stationN = indexes.unitCountStation[skey] || 0;
    if (stationN >= 3 && unit !== null) {
      return { unit: unit, median: indexes.unitMedianStation[skey], n: stationN, fallback: false, station: station };
    }
    return {
      unit: unit,
      median: indexes.unitMedianFull[key],
      n: indexes.unitCountFull[key] || 0,
      fallback: true,
      station: station,
    };
  }

  function valueScore(context) {
    const unit = context.unit;
    const mid = context.median;
    if (unit === null || unit === undefined || mid === null || mid === undefined || mid <= 0) return 50;
    const raw = (mid - unit) / mid / 0.25;
    return 50 + 50 * clamp(raw, -1, 1);
  }

  function budgetFactor(ratio) {
    if (ratio <= 1.5) return 1;
    if (ratio >= 3) return 0.15;
    const t = (ratio - 1.5) / 1.5;
    return 1 - 0.85 * Math.pow(t, 0.75);
  }

  function typeScore(listing, need) {
    const group = listing.type_group;
    const rooms = roomCount(listing.layout);
    const whole = group !== "合租";
    let score = 78;
    if (need.only_shared && !need.only_whole) score = group === "合租" ? 100 : 20;
    else if (need.only_whole && !need.only_shared) {
      if (!whole) score = 15;
      else if (need.family) {
        if (rooms === null) score = 60;
        else if (rooms >= 2) score = 100;
        else score = 40;
      } else if (need.want_two_bed) {
        if (rooms === 2) score = 100;
        else if (rooms !== null && rooms > 2) score = 78;
        else if (rooms === 1) score = 32;
        else score = 60;
      } else score = 100;
    } else if (need.family) {
      if (!whole) score = 15;
      else if (rooms === null) score = 60;
      else if (rooms >= 2) score = 100;
      else score = 40;
    } else if (need.want_two_bed) {
      if (whole && rooms === 2) score = 100;
      else if (whole && rooms !== null && rooms > 2) score = 78;
      else if (whole && rooms === 1) score = 32;
      else if (!whole) score = 28;
      else score = 55;
    }
    if (need.prefer_groups.length) {
      if (need.prefer_groups.indexOf(group) !== -1) score = 100;
      else score = Math.min(score, 35);
    }
    if (need.hard_groups.length && need.hard_groups.indexOf(group) !== -1) score = 100;
    return score;
  }

  function areaMatchScore(listing, need) {
    const mode = need.area_mode;
    if (!mode) return null;
    const area = Number(listing.area_m2);
    if (mode === "approx") {
      const target = Number(need.area_target);
      if (target <= 0) return null;
      return clamp(100 - 180 * (Math.abs(area - target) / target), 40, 100);
    }
    if (mode === "atleast") return area >= Number(need.area_target) * 0.95 ? 100 : 40;
    if (mode === "range") return Number(need.area_min) <= area && area <= Number(need.area_max) ? 100 : 40;
    return null;
  }

  function featureAdjustment(listing, need) {
    const tags = tagText(listing);
    const orientation = listing.orientation || "";
    let delta = 0;
    const pros = [];
    const cons = [];
    const notes = [];
    if (need.want_balcony && tags.indexOf("阳台") !== -1) {
      delta += 8;
      pros.push("你提到阳台，这套标签里有阳台。");
    }
    if (need.want_bath) {
      if (hasPrivateBath(listing)) {
        delta += 8;
        if (listing.type_group === "合租") pros.push("你提到独卫，这套合租标签里有独立卫生间。");
        else pros.push("你提到独卫。这是整套，卫生间属于这套房。");
      } else if (listing.type_group === "合租") notes.push("你提到独卫，但这套合租标签里没写独立卫生间，不能当成已经有。");
    }
    if (need.want_gas && tags.indexOf("燃气") !== -1) {
      delta += 6;
      pros.push("你提到燃气，标签里有燃气做饭。");
    }
    if (need.want_elevator) {
      if (listing.elevator === "有" || tags.indexOf("电梯") !== -1) {
        delta += 8;
        pros.push("你提到电梯，这条标明有电梯。");
      } else if (listing.elevator === "无") {
        delta -= 12;
        cons.push("你提到电梯，这条写的是无电梯。");
      } else notes.push("你提到电梯，但这条没写有没有电梯，不扣分，也不能当成有。");
    }
    if (need.want_south) {
      if (orientation.indexOf("南") !== -1) {
        delta += 6;
        pros.push("你希望朝南，这套朝向里有南。");
      } else if (orientation === "北") {
        delta -= 10;
        cons.push("你希望朝南，这套朝北。");
      }
    }
    return { delta: delta, pros: pros, cons: cons, notes: notes };
  }

  function fitScore(listing, need, indexes) {
    const baseType = typeScore(listing, need);
    const areaScore = areaMatchScore(listing, need);
    const adjusted = featureAdjustment(listing, need);
    let base = areaScore === null ? baseType : 0.6 * baseType + 0.4 * areaScore;
    base = clamp(base + adjusted.delta, 0, 100);
    let factor = 1;
    let ratio = null;
    if (need.budget_min === null && need.budget_max === null && !need.budget_given) {
      const mid = indexes.rentMedian[fullKey(listing)];
      if (mid) {
        ratio = rentMid(listing) / mid;
        factor = budgetFactor(ratio);
        base = clamp(base * factor, 0, 100);
      }
    }
    return {
      score: base,
      type_score: baseType,
      area_score: areaScore,
      factor: factor,
      rent_ratio: ratio,
      pros: adjusted.pros,
      cons: adjusted.cons,
      notes: adjusted.notes,
    };
  }

  function livability(listing) {
    let score = 50;
    const pros = [];
    const cons = [];
    const tags = tagText(listing);
    const furnishing = listing.furnishing || "";
    const orientation = listing.orientation || "";
    const rooms = roomCount(listing.layout);
    if (tags.indexOf("独立卫生间") !== -1 || tags.indexOf("独立卫生") !== -1) {
      score += 8;
      pros.push("标签里有独立卫生间。");
    }
    if (tags.indexOf("阳台") !== -1) {
      score += 8;
      pros.push("带阳台。");
    }
    if (tags.indexOf("干湿分离") !== -1) {
      score += 6;
      pros.push("干湿分离。");
    }
    if (tags.indexOf("全明") !== -1 || tags.indexOf("南北通透") !== -1) {
      score += 8;
      pros.push("全明或南北通透。");
    }
    if (tags.indexOf("精装") !== -1 || furnishing.indexOf("精装") !== -1) {
      score += 6;
      pros.push("精装。");
    }
    const year = parseYear(listing.year_built);
    if (year !== null) {
      if (year >= 2018) {
        score += 8;
        pros.push("建成年份 " + year + "，相对较新。");
      } else if (year >= 2008) {
        score += 5;
        pros.push("建成年份 " + year + "。");
      } else if (year >= 2000) score += 2;
    }
    if (orientation.indexOf("南") !== -1) {
      score += 3;
      pros.push("朝南。这个片区朝南很常见，只算小幅优点。");
    }
    if (listing.elevator === "有") {
      score += 6;
      pros.push("有电梯。");
    }
    const area = Number(listing.area_m2 || 0);
    if (listing.type_group === "合租" && rooms === 6) {
      score -= 15;
      cons.push("6 室合租，室友多。");
    } else if (listing.type_group === "合租" && rooms !== null && rooms >= 5) cons.push(rooms + " 室合租，室友比较多。");
    if (listing.type_group === "合租" && area > 0 && area < 8) {
      score -= 12;
      cons.push("合租面积只有 " + fmtNum(area) + " ㎡，小于 8 ㎡。");
    } else if (listing.type_group === "合租" && area > 0 && area < 15) cons.push("合租展示面积 " + fmtNum(area) + " ㎡，空间偏小。");
    if (orientation === "北") {
      score -= 8;
      cons.push("朝北。");
    }
    if (listing.elevator === "无") {
      const floor = listing.floor || "";
      if (floorIsHigh(floor)) {
        score -= 10;
        cons.push("没有电梯，而且楼层偏高（" + floor + "）。");
      } else cons.push("没有电梯。");
    }
    return { score: clamp(score, 0, 100), pros: pros, cons: cons };
  }

  function signScore(listing) {
    const tags = listing.tags || [];
    const blob = tags.join(" ");
    if (listing.source === "自如") {
      if (tags.some(function (tag) { return tag.indexOf("最多签至2026/12") !== -1; })) {
        return { score: 25, pros: [], cons: ["标签写着最多签到 2026 年 12 月，租期很短，更像过渡，这项记 25 分。"], notes: [] };
      }
      const move = listing.move_in || "";
      const status = listing.availability_status || "";
      if (move.indexOf("随时入住") !== -1) return { score: 95, pros: ["写了随时入住。"], cons: [], notes: [] };
      if (status === "可签约") return { score: 90, pros: ["自如状态是可签约。"], cons: [], notes: [] };
      if (status === "转租/可签约") return { score: 70, pros: [], cons: ["状态是转租/可签约，能签，但要接上当前租约。"], notes: [] };
      if (status === "可预订") return { score: 62, pros: [], cons: ["状态是可预订，还不是马上可签约。"], notes: [] };
      return { score: 60, pros: [], cons: [], notes: ["自如没有写明可签约、转租或可预订。"] };
    }
    let score = 58;
    const bits = [];
    const status = listing.availability_status || "";
    if (status.indexOf("随时看房") !== -1 || blob.indexOf("随时看房") !== -1) {
      score += 8;
      bits.push("随时看房");
    }
    if (blob.indexOf("押一付一") !== -1) {
      score += 8;
      bits.push("押一付一");
    }
    if (blob.indexOf("新上") !== -1) {
      score += 6;
      bits.push("新上");
    }
    if (blob.indexOf("官方核验") !== -1) {
      score += 6;
      bits.push("官方核验");
    }
    score = Math.min(95, score);
    return {
      score: score,
      pros: bits.length ? ["看房或付款标签：" + bits.join("、") + "。"] : [],
      cons: [],
      notes: ["贝壳列表没有和自如对等的「可签约」字段。这里从大约 58 分起，只按随时看房、押一付一、新上、官方核验加减。不能因为没有「可签约」三个字，就说它不如自如可签。"],
    };
  }

  function commuteParts(listing) {
    const station = listing.nearest_metro || "";
    const source = listing.station_source || "unknown";
    const sourceText = STATION_SOURCE_TEXT[source] || source;
    const meters = listing.metro_distance_m;
    const hasMeters = !missing(meters);
    const score = 0.6 * stationScore(station) + 0.4 * walkScore(hasMeters ? meters : null);
    const pros = [];
    const cons = [];
    const notes = [];
    if (!station) cons.push("没有标注地铁站，不能把这套说成靠近金海路 2727 号。");
    else if (station === "顾唐路") pros.push("地铁是顾唐路站，通勤优先级最高。公开指引是 9 号线顾唐路站 1 号口出站向东约 100 米到金海路 2727 号（另有说明写约 250 米）。");
    else if (station === "民雷路") pros.push("地铁是民雷路站，在顾唐路东侧 1 站，大约 3 分钟，仍算方便，但不如顾唐路近。");
    else if (station === "曹路") cons.push("地铁是曹路站，在顾唐路东侧大约 2 站、约 5 分钟，通勤优先级低于顾唐路和民雷路。");
    if (source === "ziroom_field" || source === "beike_field") notes.push("站点来源：" + sourceText + "。");
    else if (source === "unknown") notes.push("站点来源：未知。");
    else cons.push("站点来源要按原话理解：" + sourceText + "。不能把推断说成这条房源的实测。");
    if (hasMeters) {
      notes.push("步行约 " + fmtNum(meters) + " 米。这是到车站的距离，不是到金海路 2727 号门口的距离。");
      if (Number(meters) >= 2000) cons.push("走到地铁站大约 " + fmtNum(meters) + " 米，偏远。");
      else if (Number(meters) <= 400) pros.push("走到地铁站大约 " + fmtNum(meters) + " 米，比较近。");
    } else notes.push("没有步行米数，步行分按 40 计。不编造，也不借用同小区其他房源的米数。");
    return { score: score, pros: pros, cons: cons, notes: notes };
  }

  function valueParts(listing, context) {
    const pros = [];
    const cons = [];
    const notes = [];
    const station = context.station || "未知";
    const group = context.fallback
      ? "同平台同类型（" + listing.source + "·" + listing.type_group + "，同站不足 3 套，已退回全组，n=" + context.n + "）"
      : "同平台同类型同站点（" + listing.source + "·" + listing.type_group + "·" + station + "，n=" + context.n + "）";
    if (context.unit === null || context.unit === undefined || context.median === null || context.median === undefined) {
      notes.push("缺少面积或租金，性价比记 50，不和其他房源硬比。");
      return { pros: pros, cons: cons, notes: notes };
    }
    const score = valueScore(context);
    const sentence = "展示单价约 " + fmtNum(context.unit) + " 元/㎡，" + group + "的中位单价约 " + fmtNum(context.median) + " 元/㎡。只在这一组里比较，不能和另一家平台、也不能和另一种面积口径直接说谁更便宜。";
    if (score >= 68) pros.push("性价比：" + sentence);
    else if (score <= 38) cons.push("性价比：" + sentence);
    else notes.push("性价比：" + sentence);
    return { pros: pros, cons: cons, notes: notes };
  }

  function priceLine(listing) {
    const tags = tagText(listing);
    let money;
    if (listing.is_range_price) {
      money = listing.rent_display + " 元/月（区间价；筛选用下限 " + fmtNum(listing.rent_low) + "，打分用中值 " + fmtNum(rentMid(listing)) + "，介绍仍写区间）";
    } else money = listing.rent_display + " 元/月";
    if (listing.source === "自如") return money + "。自如季付价，服务费另计";
    let extra = "。贝壳展示月租";
    if (tags.indexOf("押一付一") !== -1) extra += "；标签含押一付一";
    return money + extra;
  }

  function areaLine(listing) {
    const area = fmtNum(listing.area_m2);
    const kind = (listing.area_type || "").trim();
    if (kind) return area + " ㎡（" + kind + "）";
    if (listing.source === "自如" && listing.type_group === "合租") return area + " ㎡（这条没单列面积口径。自如合租多为使用面积，空着的字段不当成已经核实）";
    if (listing.source === "自如") return area + " ㎡（这条没单列面积口径。自如整租多为建筑面积，空着的字段不当成已经核实）";
    return area + " ㎡（面积口径未标注）";
  }

  function captureLine(listing) {
    const raw = listing.capture_time || "";
    const matched = raw.match(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
    if (matched) return matched[1] + " " + matched[2] + "（北京时间）";
    return raw || "未标注";
  }

  function uniquePush(list, item) {
    if (list.indexOf(item) === -1) list.push(item);
  }

  function explain(listing, parts) {
    const pros = [];
    const cons = [];
    const notes = [];
    parts.commute.pros.forEach(function (item) { pros.push(item); });
    parts.commute.cons.forEach(function (item) { cons.push(item); });
    parts.commute.notes.forEach(function (item) { notes.push(item); });
    parts.value.pros.forEach(function (item) { pros.push(item); });
    parts.value.cons.forEach(function (item) { cons.push(item); });
    parts.value.notes.forEach(function (item) { notes.push(item); });
    parts.fit.pros.forEach(function (item) { pros.push(item); });
    parts.fit.cons.forEach(function (item) { cons.push(item); });
    parts.fit.notes.forEach(function (item) { notes.push(item); });
    if (parts.fit.rent_ratio !== null && parts.fit.factor < 0.98) {
      cons.push("没有填写预算，而这套月租大约是同平台同类型中位数的 " + parts.fit.rent_ratio.toFixed(1) + " 倍，需求匹配被压低，避免特别贵的房子只因为靠近地铁就排到最前。");
    }
    if (listing.type_group !== "合租" && roomCount(listing.layout) !== null && parts.need.family && roomCount(listing.layout) >= 2) {
      pros.push("整套 " + roomCount(listing.layout) + " 室，符合三口之家要整套、至少两室。");
    }
    parts.live.pros.forEach(function (item) { pros.push(item); });
    parts.live.cons.forEach(function (item) { cons.push(item); });
    parts.sign.pros.forEach(function (item) { pros.push(item); });
    parts.sign.cons.forEach(function (item) { cons.push(item); });
    parts.sign.notes.forEach(function (item) { notes.push(item); });
    let consOut = cons;
    if (cons.some(function (item) { return item !== "朝北。" && item.indexOf("朝北") !== -1; })) {
      consOut = cons.filter(function (item) { return item !== "朝北。"; });
    }
    const dedupedPros = [];
    const dedupedCons = [];
    pros.forEach(function (item) { uniquePush(dedupedPros, item); });
    consOut.forEach(function (item) { uniquePush(dedupedCons, item); });
    if (!dedupedPros.length) dedupedPros.push("没有单列的突出优点。请看五项分数，并打开原链接核对。");
    if (!dedupedCons.length) dedupedCons.push("页面信息里没有写明明显硬伤。价格和是否还在租仍会变。");
    return { pros: dedupedPros.slice(0, 5), cons: dedupedCons.slice(0, 5), notes: notes };
  }

  function passesArea(listing, need) {
    const area = Number(listing.area_m2);
    if (need.area_mode === "approx") {
      const target = Number(need.area_target);
      return target * 0.75 <= area && area <= target * 1.35;
    }
    if (need.area_mode === "atleast") return area >= Number(need.area_target) * 0.95;
    if (need.area_mode === "range") return Number(need.area_min) <= area && area <= Number(need.area_max);
    return true;
  }

  function filterListings(listings, need) {
    const steps = [];
    let current = listings.slice();
    function apply(name, predicate, hint) {
      const next = current.filter(predicate);
      steps.push({ name: name, before: current.length, after: next.length, hint: hint });
      current = next;
    }
    if (need.platform === "自如" || need.platform === "贝壳") {
      apply("platform", function (item) { return item.source === need.platform; }, "平台限制把房源筛空了，可以改成「全部」。");
    }
    if (need.brand) apply("brand", function (item) { return (item.brand || "").indexOf(need.brand) !== -1; }, "品牌限制把房源筛空了。");
    if (need.budget_max !== null) apply("budget", function (item) { return Number(item.rent_low) <= Number(need.budget_max); }, "预算上限把房源筛空了。区间价用下限判断是否超支。");
    if (need.budget_min !== null) apply("budget", function (item) { return Number(item.rent_high) >= Number(need.budget_min); }, "预算下限把房源筛空了。");
    if (need.area_mode) apply("area", function (item) { return passesArea(item, need); }, "面积条件把房源筛空了，可以放宽大约或至少。");
    if (need.only_shared && !need.only_whole) apply("type", function (item) { return item.type_group === "合租"; }, "只要合租，把其他类型筛掉了。");
    if (need.only_whole && !need.only_shared) apply("type", function (item) { return item.type_group !== "合租"; }, "只要整套，合租被筛掉了。");
    if (need.hard_groups.length) apply("type", function (item) { return need.hard_groups.indexOf(item.type_group) !== -1; }, "点名的类型（心舍 / 自如寓 / 独栋）没有剩下的房源。");
    if (need.family) apply("type", function (item) { return item.type_group !== "合租" && (roomCount(item.layout) || 0) >= 2; }, "三口之家要整套且至少两室，这个条件把房源筛空了。");
    if (need.only_two) apply("type", function (item) { return item.type_group !== "合租" && roomCount(item.layout) === 2; }, "只要两室整套，没有剩下的房源。");
    if (need.only_one && !need.only_shared) apply("type", function (item) { return item.type_group !== "合租" && roomCount(item.layout) === 1; }, "只要一室整套，没有剩下的房源。");
    if (need.stations.length) apply("station", function (item) { return need.stations.indexOf(item.nearest_metro || "") !== -1; }, "指定地铁站后没有房源。没标站点的不会被算作该站。");
    if (need.want_bath === "hard") apply("feature", hasPrivateBath, "只要独卫把房源筛空了。合租必须标签写了独立卫生间。");
    if (need.want_balcony === "hard") apply("feature", function (item) { return tagText(item).indexOf("阳台") !== -1; }, "只要阳台把房源筛空了。");
    if (need.want_gas === "hard") apply("feature", function (item) { return tagText(item).indexOf("燃气") !== -1; }, "只要燃气把房源筛空了。");
    if (need.want_elevator === "hard") apply("feature", function (item) { return item.elevator === "有" || tagText(item).indexOf("电梯") !== -1; }, "只要电梯把房源筛空了。没写电梯的贝壳房源不会被当成有电梯。");
    if (need.want_south === "hard") apply("feature", function (item) { return (item.orientation || "").indexOf("南") !== -1; }, "只要朝南把房源筛空了。");
    return { current: current, steps: steps };
  }

  function scoreListing(listing, need, indexes, weights) {
    const commute = commuteParts(listing);
    const context = valueContext(listing, indexes);
    const value = valueScore(context);
    const valueBits = valueParts(listing, context);
    const fit = fitScore(listing, need, indexes);
    const live = livability(listing);
    const sign = signScore(listing);
    const total = weights.commute * commute.score + weights.value * value + weights.fit * fit.score + weights.live * live.score + weights.sign * sign.score;
    const explained = explain(listing, { need: need, commute: commute, value: valueBits, fit: fit, live: live, sign: sign });
    return {
      scores: { commute: commute.score, value: value, fit: fit.score, live: live.score, sign: sign.score, total: total },
      value_group: { fallback: context.fallback, n: context.n, median_unit: context.median, unit: context.unit, station: context.station },
      pros: explained.pros,
      cons: explained.cons,
      notes: explained.notes,
      price_line: priceLine(listing),
      area_line: areaLine(listing),
      capture_line: captureLine(listing),
    };
  }

  function describeNeed(need, profile) {
    const bits = [PROFILE_LABEL[profile]];
    if (need.platform === "自如" || need.platform === "贝壳") bits.push("只看" + need.platform);
    if (need.brand) bits.push("品牌含" + need.brand);
    if (need.budget_max !== null && need.budget_min !== null) bits.push("预算 " + fmtNum(need.budget_min) + "–" + fmtNum(need.budget_max) + " 元");
    else if (need.budget_max !== null) bits.push("预算上限 " + fmtNum(need.budget_max) + " 元");
    else if (need.budget_min !== null) bits.push("预算下限 " + fmtNum(need.budget_min) + " 元");
    else bits.push("未设预算（过贵的会在需求匹配里降权）");
    if (need.area_mode === "approx") bits.push("面积大约 " + fmtNum(need.area_target) + " ㎡（保留 75%–135%）");
    else if (need.area_mode === "atleast") bits.push("面积至少 " + fmtNum(need.area_target) + " ㎡（低于目标 95% 的去掉）");
    else if (need.area_mode === "range") bits.push("面积 " + fmtNum(need.area_min) + "–" + fmtNum(need.area_max) + " ㎡");
    if (need.only_shared && !need.only_whole) bits.push("只要合租");
    if (need.only_whole && !need.only_shared) bits.push("只要整套");
    if (need.family) bits.push("三口之家：整套且至少两室");
    else if (need.want_two_bed) bits.push("偏向两居");
    if (need.hard_groups.length) bits.push("只要" + need.hard_groups.join("、"));
    else if (need.prefer_groups.length) bits.push("点名" + need.prefer_groups.join("、"));
    if (need.stations.length) bits.push("地铁站：" + need.stations.join("或"));
    const hardFeatures = [];
    const softFeatures = [];
    [["独卫", "want_bath"], ["阳台", "want_balcony"], ["燃气", "want_gas"], ["电梯", "want_elevator"], ["朝南", "want_south"]].forEach(function (pair) {
      if (need[pair[1]] === "hard") hardFeatures.push(pair[0]);
      else if (need[pair[1]] === "soft") softFeatures.push(pair[0]);
    });
    if (hardFeatures.length) bits.push("硬性要" + hardFeatures.join("、"));
    if (softFeatures.length) bits.push("提到" + softFeatures.join("、"));
    return bits.join("；");
  }

  function recommend(listings, need, topN) {
    const limit = topN || 5;
    const profile = profileOf(need);
    const weights = normalizeWeights(WEIGHT_TABLE[profile]);
    const filtered = filterListings(listings, need);
    const indexes = prepare(listings);
    const scored = filtered.current.map(function (listing) {
      const detail = scoreListing(listing, need, indexes, weights);
      detail.listing = listing;
      return detail;
    });
    scored.sort(function (a, b) {
      if (b.scores.total !== a.scores.total) return b.scores.total - a.scores.total;
      const rent = Number(a.listing.rent_low) - Number(b.listing.rent_low);
      if (rent !== 0) return rent;
      if (a.listing.listing_id < b.listing.listing_id) return -1;
      if (a.listing.listing_id > b.listing.listing_id) return 1;
      return 0;
    });
    scored.forEach(function (item, index) { item.rank = index + 1; });
    const alternatives = [];
    if (!need.only_shared) {
      const head = scored.slice(0, 5);
      if (head.length && head.every(function (item) { return item.listing.type_group === "合租"; })) {
        const headIds = {};
        head.forEach(function (item) { headIds[item.listing.listing_id] = true; });
        scored.forEach(function (item) {
          if (alternatives.length >= 2) return;
          if (headIds[item.listing.listing_id]) return;
          if (item.listing.type_group !== "合租") alternatives.push(item);
        });
      }
    }
    let emptyHint = "";
    if (!scored.length) {
      for (let i = filtered.steps.length - 1; i >= 0; i -= 1) {
        if (filtered.steps[i].after === 0) {
          emptyHint = filtered.steps[i].hint;
          break;
        }
      }
      if (!emptyHint) emptyHint = "没有同时满足这些条件的房源。可以放宽预算、面积或类型。";
    }
    return {
      need: need,
      profile: profile,
      profile_label: PROFILE_LABEL[profile],
      weights: weights,
      summary: describeNeed(need, profile),
      steps: filtered.steps,
      matched_count: scored.length,
      results: scored,
      top: scored.slice(0, limit),
      table: scored.slice(0, 15),
      alternatives: alternatives,
      empty_hint: emptyHint,
    };
  }

  function formatWeights(weights) {
    return [
      ["commute", "通勤"],
      ["value", "性价比"],
      ["fit", "需求匹配"],
      ["live", "宜居"],
      ["sign", "可签约与租期"],
    ].map(function (pair) {
      return pair[1] + " " + (weights[pair[0]] * 100).toFixed(1) + "%";
    }).join(" · ");
  }

  return {
    recommend: recommend,
    buildNeed: buildNeed,
    parseText: parseText,
    formatWeights: formatWeights,
    STATION_SOURCE_TEXT: STATION_SOURCE_TEXT,
    PROFILE_LABEL: PROFILE_LABEL,
  };
});
