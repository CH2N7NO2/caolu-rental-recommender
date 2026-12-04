/* 首次兴趣选择。标签都来自这 244 套真实房源，或评分细则里的身份。
   和筛选栏一起用：兴趣先定范围，筛选栏和自然语言只再收窄，不把范围悄悄放宽。
   全不选 = 不额外过滤，按默认上班通勤排序。选择存在 localStorage，下次打开仍用，可再改。 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.CaoluInterests = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  const STORAGE_KEY = "caolu-interests-v1";
  const BUDGET_BANDS = [
    { id: "le2000", label: "2000元及以下", min: null, max: 2000 },
    { id: "2000-4000", label: "2000–4000元", min: 2000, max: 4000 },
    { id: "4000-6000", label: "4000–6000元", min: 4000, max: 6000 },
    { id: "6000-8000", label: "6000–8000元", min: 6000, max: 8000 },
    { id: "ge8000", label: "8000元以上", min: 8000, max: null },
  ];
  const AMENITY_TAGS = ["精装", "押一付一", "随时看房", "官方核验", "近地铁", "干湿分离", "独立阳台", "燃气做饭", "独立卫生间", "全明户型"];
  const TYPE_OPTIONS = [
    { id: "整租", label: "整租" },
    { id: "合租", label: "合租" },
    { id: "心舍", label: "心舍" },
    { id: "自如寓", label: "自如寓" },
    { id: "独栋公寓", label: "独栋公寓" },
  ];
  const STATION_OPTIONS = [
    { id: "顾唐路", label: "近顾唐路" },
    { id: "民雷路", label: "近民雷路" },
    { id: "曹路", label: "近曹路" },
  ];
  const PERSONA_OPTIONS = [
    { id: "学生", label: "学生" },
    { id: "上班族", label: "上班族" },
    { id: "三口之家", label: "三口之家" },
  ];
  /* v2：生活配套需求。不过滤房源，只改「生活配套」权重和需求匹配；依据见 data/amenities.js 的逐小区来源。 */
  const LIFE_OPTIONS = [
    { id: "不做饭", label: "不做饭 / 常点外卖", flag: "no_cook" },
    { id: "平价小店", label: "楼下要有平价好吃的小店", flag: "want_cheap" },
    { id: "电动车", label: "有电动车，要能停能充", flag: "want_ebike" },
    { id: "共享单车", label: "骑共享单车去地铁", flag: "want_bike" },
    { id: "学区", label: "需要学区（孩子上学）", flag: "want_school" },
    { id: "菜场", label: "常去菜场买菜", flag: "want_market" },
    { id: "近医院", label: "带老人 / 小孩，要近医院", flag: "want_hospital" },
  ];
  const PLATFORM_OPTIONS = [
    { id: "自如", label: "自如" },
    { id: "贝壳", label: "贝壳" },
  ];
  /* 朝向用房源 orientation 原文，不另造「朝南户型」之类的标签。未标注是字段为空的 15 套。 */
  const ORIENTATION_OPTIONS = [
    { id: "南", label: "南" },
    { id: "南北", label: "南北" },
    { id: "北", label: "北" },
    { id: "东", label: "东" },
    { id: "西", label: "西" },
    { id: "东南", label: "东南" },
    { id: "南西", label: "南西" },
    { id: "东西", label: "东西" },
    { id: "多种朝向", label: "多种朝向" },
    { id: "未标注", label: "未标注" },
  ];
  /* 四套都在合并库里，用来给第一次打开的人打勾，不另编房子。 */
  const SAMPLE_IDS = [
    "810509457",
    "809374106",
    "SH2091180710470615040",
    "SH2230562936705777664",
  ];

  function emptyInterests() {
    return {
      onboarded: false,
      types: [],
      stations: [],
      personas: [],
      platforms: [],
      budgets: [],
      tags: [],
      orientations: [],
      life: [],
      listingIds: [],
    };
  }

  function asList(value) {
    return Array.isArray(value) ? value.filter(function (item) { return typeof item === "string" && item; }) : [];
  }

  function normalize(raw) {
    const base = emptyInterests();
    if (!raw || typeof raw !== "object") return base;
    base.onboarded = raw.onboarded === true;
    base.types = asList(raw.types);
    base.stations = asList(raw.stations);
    base.personas = asList(raw.personas);
    base.platforms = asList(raw.platforms);
    base.budgets = asList(raw.budgets);
    base.tags = asList(raw.tags);
    base.orientations = asList(raw.orientations);
    base.life = asList(raw.life);
    base.listingIds = asList(raw.listingIds);
    return base;
  }

  function loadInterests(storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return emptyInterests();
      return normalize(JSON.parse(raw));
    } catch (error) {
      return emptyInterests();
    }
  }

  function saveInterests(storage, interests) {
    storage.setItem(STORAGE_KEY, JSON.stringify(normalize(interests)));
  }

  function bandById(id) {
    for (let i = 0; i < BUDGET_BANDS.length; i += 1) {
      if (BUDGET_BANDS[i].id === id) return BUDGET_BANDS[i];
    }
    return null;
  }

  function overlapsBand(listing, band) {
    if (band.max != null && Number(listing.rent_low) > band.max) return false;
    if (band.min != null && Number(listing.rent_high) < band.min) return false;
    return true;
  }

  function listingBlob(listing) {
    return (listing.tags || []).join(" ");
  }

  function textHasPersona(need) {
    return Boolean(need.family || need.student || /上班|工作/.test(need.text || ""));
  }

  function priorityPersona(personas) {
    if (personas.indexOf("三口之家") !== -1) return "三口之家";
    if (personas.indexOf("学生") !== -1) return "学生";
    if (personas.indexOf("上班族") !== -1) return "上班族";
    return null;
  }

  function unionBands(ids) {
    const bands = ids.map(bandById).filter(Boolean).slice().sort(function (a, b) {
      return (a.min == null ? -1 : a.min) - (b.min == null ? -1 : b.min);
    });
    if (!bands.length) return { contiguous: false, min: null, max: null };
    let contiguous = true;
    for (let i = 1; i < bands.length; i += 1) {
      const prev = bands[i - 1];
      const curr = bands[i];
      if (prev.max == null) continue;
      if (curr.min == null || curr.min > prev.max) contiguous = false;
    }
    return {
      contiguous: contiguous,
      min: bands[0].min,
      max: bands[bands.length - 1].max,
    };
  }

  function interestTypeMode(types) {
    const share = types.indexOf("合租") !== -1;
    const whole = types.indexOf("整租") !== -1;
    const products = types.filter(function (item) { return item === "心舍" || item === "自如寓" || item === "独栋公寓"; });
    if (!share && !whole && !products.length) return { mode: "any", products: [] };
    if (share && !whole && !products.length) return { mode: "share", products: [] };
    if (!share && !whole && products.length) return { mode: "products", products: products };
    if (!share) return { mode: "whole", products: products };
    return { mode: "any", products: products };
  }

  function compose(need, interests) {
    const state = normalize(interests);
    const next = Object.assign({}, need, {
      hard_groups: (need.hard_groups || []).slice(),
      prefer_groups: (need.prefer_groups || []).slice(),
      stations: (need.stations || []).slice(),
    });
    const notes = [];
    let conflict = "";

    const typeMode = interestTypeMode(state.types);
    const nlShare = next.only_shared && !next.only_whole;
    const nlWhole = next.only_whole && !next.only_shared;
    if ((typeMode.mode === "share" && nlWhole) || ((typeMode.mode === "whole" || typeMode.mode === "products") && nlShare)) {
      conflict = "兴趣标签里的整租/合租和这句话相反，两个条件没有交集。请改兴趣，或改掉需求里的户型。";
    } else if (typeMode.mode === "share") {
      next.only_shared = true;
      next.only_whole = false;
    } else if (typeMode.mode === "products") {
      next.only_whole = true;
      next.only_shared = false;
      next.hard_groups = typeMode.products.slice();
    } else if (typeMode.mode === "whole") {
      next.only_whole = true;
      next.only_shared = false;
      if (typeMode.products.length) next.prefer_groups = typeMode.products.slice();
    }

    if (!conflict && state.stations.length && next.stations.length) {
      const both = next.stations.filter(function (item) { return state.stations.indexOf(item) !== -1; });
      if (!both.length) conflict = "兴趣里的地铁站和这句话点名的站没有交集。未知站点不会被算进任一站。";
      else next.stations = both;
    } else if (!conflict && state.stations.length) {
      next.stations = state.stations.slice();
    }

    if (!conflict && state.platforms.length === 1) {
      if (next.platform === "全部") next.platform = state.platforms[0];
      else if (next.platform !== state.platforms[0]) conflict = "兴趣里的平台和筛选栏不一致，没有同时属于两家的房子。";
    }

    const persona = priorityPersona(state.personas);
    if (!conflict && persona && !textHasPersona(next)) {
      if (persona === "三口之家") next.family = true;
      else if (persona === "学生") next.student = true;
      if (state.personas.length > 1) notes.push("同时勾了多个身份，按三口之家、学生、上班族的顺序只用「" + persona + "」来定权重。");
    } else if (persona && textHasPersona(next) && state.personas.length) {
      notes.push("需求这句话里已经写了身份，权重以这句话为准，兴趣里的身份这次不覆盖它。");
    }
    if (!conflict && next.family && next.only_shared && !next.only_whole) {
      conflict = "三口之家要整套且至少两室，但当前又限定了合租，没有交集。";
    }

    if (state.budgets.length) {
      next.budget_given = true;
      const union = unionBands(state.budgets);
      if (union.contiguous) {
        if (union.max != null) next.budget_max = next.budget_max == null ? union.max : Math.min(Number(next.budget_max), union.max);
        if (union.min != null) next.budget_min = next.budget_min == null ? union.min : Math.max(Number(next.budget_min), union.min);
        if (next.budget_min != null && next.budget_max != null && next.budget_min > next.budget_max) {
          conflict = "兴趣里的预算档和筛选栏里的预算没有交集。";
        }
      }
    }

    if (persona === "上班族" && !textHasPersona(next)) next.worker = true;
    state.life.forEach(function (id) {
      LIFE_OPTIONS.forEach(function (item) {
        if (item.id === id) next[item.flag] = true;
      });
    });
    if (state.life.length) notes.push("生活需求不筛掉房源，只把生活配套权重 +8 后归一化，并在需求匹配里按真实配套加减分；查不到的写「未核实」，不当成有。");
    state.tags.forEach(function (tag) {
      if (tag === "独立卫生间" && !next.want_bath) next.want_bath = "soft";
      if (tag === "独立阳台" && !next.want_balcony) next.want_balcony = "soft";
      if (tag === "燃气做饭" && !next.want_gas) next.want_gas = "soft";
    });
    const namedOri = state.orientations.filter(function (item) { return item !== "未标注"; });
    if (namedOri.length && namedOri.every(function (item) { return item.indexOf("南") !== -1; })) {
      if (!next.want_south) next.want_south = "soft";
    }
    if (next.family && state.types.indexOf("合租") !== -1 && typeMode.mode !== "share") {
      notes.push("勾了三口之家，所以仍只要整套且至少两室；同时勾着的合租不会单独放出来。");
    }

    if (state.budgets.length) notes.push("预算档按勾选档的并集过滤；不相邻的档不会把中间租金也算进去。再填写预算时取交集。");
    if (state.tags.length) notes.push("设施标签至少命中一个才保留。页面没写该标签的房子不会被当成有。");
    if (state.orientations.length) notes.push("朝向按勾选的原文取并集。只勾带「南」的朝向时，需求匹配会按朝南小幅加分。");
    if (!state.types.length && !state.stations.length && !state.personas.length && !state.platforms.length && !state.budgets.length && !state.tags.length && !state.orientations.length && !state.life.length && !state.listingIds.length) {
      notes.push("兴趣一个都没勾，不额外过滤，按默认上班通勤给全部通过筛选的房子排序。");
    }

    function keep(listing) {
      if (state.budgets.length) {
        const hit = state.budgets.some(function (id) {
          const band = bandById(id);
          return band && overlapsBand(listing, band);
        });
        if (!hit) return false;
      }
      if (state.tags.length) {
        const blob = listingBlob(listing);
        const hit = state.tags.some(function (tag) { return blob.indexOf(tag) !== -1; });
        if (!hit) return false;
      }
      if (state.orientations.length) {
        const ori = listing.orientation || "未标注";
        if (state.orientations.indexOf(ori) === -1) return false;
      }
      return true;
    }

    return {
      need: next,
      conflict: conflict,
      keep: keep,
      pinnedIds: state.listingIds.slice(),
      notes: notes,
      interests: state,
    };
  }

  function finalize(result, composed, listings) {
    if (composed.conflict) {
      return Object.assign({}, result, {
        results: [],
        top: [],
        table: [],
        alternatives: [],
        matched_count: 0,
        empty_hint: composed.conflict,
        removed_pins: [],
        interest_notes: composed.notes,
      });
    }
    const pinnedSet = {};
    composed.pinnedIds.forEach(function (id) { pinnedSet[id] = true; });
    const kept = [];
    result.results.forEach(function (item) {
      if (!composed.keep(item.listing)) return;
      const copy = Object.assign({}, item, { pinned: Boolean(pinnedSet[item.listing.listing_id]) });
      kept.push(copy);
    });
    const pinned = [];
    const rest = [];
    kept.forEach(function (item) {
      if (item.pinned) pinned.push(item);
      else rest.push(item);
    });
    const rows = pinned.concat(rest);
    rows.forEach(function (item, index) { item.rank = index + 1; });
    const alternatives = [];
    if (!composed.need.only_shared) {
      const head = rows.slice(0, 5);
      if (head.length && head.every(function (item) { return item.listing.type_group === "合租"; })) {
        const headIds = {};
        head.forEach(function (item) { headIds[item.listing.listing_id] = true; });
        rows.forEach(function (item) {
          if (alternatives.length >= 2) return;
          if (headIds[item.listing.listing_id]) return;
          if (item.listing.type_group !== "合租") alternatives.push(item);
        });
      }
    }
    const keptIds = {};
    rows.forEach(function (item) { keptIds[item.listing.listing_id] = true; });
    const byId = {};
    (listings || []).forEach(function (item) { byId[item.listing_id] = item; });
    const removed = [];
    composed.pinnedIds.forEach(function (id) {
      if (keptIds[id] || !byId[id]) return;
      removed.push(byId[id]);
    });
    let emptyHint = rows.length ? "" : (result.empty_hint || "兴趣标签把剩下的房源也筛空了。可以少勾几个标签，或放宽预算。");
    if (!rows.length && result.matched_count > 0) emptyHint = "评分细则的硬过滤还有房源，但兴趣里的预算档或设施标签把它们筛空了。可以少勾几个，或改筛选栏。";
    return Object.assign({}, result, {
      results: rows,
      top: rows.slice(0, 5),
      table: rows.slice(0, 15),
      alternatives: alternatives,
      matched_count: rows.length,
      empty_hint: emptyHint,
      removed_pins: removed,
      interest_notes: composed.notes,
    });
  }

  function countsFor(listings) {
    const typeCounts = {};
    const stationCounts = {};
    const platformCounts = {};
    const tagCounts = {};
    const budgetCounts = {};
    TYPE_OPTIONS.forEach(function (item) { typeCounts[item.id] = 0; });
    STATION_OPTIONS.forEach(function (item) { stationCounts[item.id] = 0; });
    PLATFORM_OPTIONS.forEach(function (item) { platformCounts[item.id] = 0; });
    AMENITY_TAGS.forEach(function (tag) { tagCounts[tag] = 0; });
    const orientationCounts = {};
    ORIENTATION_OPTIONS.forEach(function (item) { orientationCounts[item.id] = 0; });
    BUDGET_BANDS.forEach(function (band) { budgetCounts[band.id] = 0; });
    listings.forEach(function (listing) {
      if (Object.prototype.hasOwnProperty.call(typeCounts, listing.type_group)) typeCounts[listing.type_group] += 1;
      if (Object.prototype.hasOwnProperty.call(stationCounts, listing.nearest_metro || "")) stationCounts[listing.nearest_metro] += 1;
      if (Object.prototype.hasOwnProperty.call(platformCounts, listing.source)) platformCounts[listing.source] += 1;
      const blob = listingBlob(listing);
      AMENITY_TAGS.forEach(function (tag) {
        if (blob.indexOf(tag) !== -1) tagCounts[tag] += 1;
      });
      const ori = listing.orientation || "未标注";
      if (Object.prototype.hasOwnProperty.call(orientationCounts, ori)) orientationCounts[ori] += 1;
      BUDGET_BANDS.forEach(function (band) {
        if (overlapsBand(listing, band)) budgetCounts[band.id] += 1;
      });
    });
    return { typeCounts: typeCounts, stationCounts: stationCounts, platformCounts: platformCounts, tagCounts: tagCounts, budgetCounts: budgetCounts, orientationCounts: orientationCounts };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    BUDGET_BANDS: BUDGET_BANDS,
    AMENITY_TAGS: AMENITY_TAGS,
    TYPE_OPTIONS: TYPE_OPTIONS,
    STATION_OPTIONS: STATION_OPTIONS,
    PERSONA_OPTIONS: PERSONA_OPTIONS,
    PLATFORM_OPTIONS: PLATFORM_OPTIONS,
    LIFE_OPTIONS: LIFE_OPTIONS,
    ORIENTATION_OPTIONS: ORIENTATION_OPTIONS,
    SAMPLE_IDS: SAMPLE_IDS,
    emptyInterests: emptyInterests,
    normalize: normalize,
    loadInterests: loadInterests,
    saveInterests: saveInterests,
    compose: compose,
    finalize: finalize,
    countsFor: countsFor,
    overlapsBand: overlapsBand,
  };
});
