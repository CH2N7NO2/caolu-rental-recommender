/* 页面只负责把表单交给 js/scoring.js，再把结果画出来。不请求房源接口。 */
(function () {
  var data = window.CAOLU_DATA;
  var form = document.getElementById("filters");
  var results = document.getElementById("results");
  var areaMode = document.getElementById("area-mode");
  var area2 = document.getElementById("area-value-2");
  var areaRow = document.getElementById("area-row");

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function syncArea() {
    var range = areaMode.value === "range";
    area2.hidden = !range;
    areaRow.classList.toggle("range", range);
  }

  function field(id) {
    return document.getElementById(id).value.trim();
  }

  function readNeed() {
    return window.CaoluScore.buildNeed({
      text: field("need"),
      platform: field("platform"),
      budgetMax: field("budget-max"),
      budgetMin: field("budget-min"),
      areaMode: field("area-mode"),
      areaValue: field("area-value"),
      areaValue2: field("area-value-2"),
    });
  }

  function bars(scores) {
    var rows = [
      ["通勤", scores.commute],
      ["性价比", scores.value],
      ["需求匹配", scores.fit],
      ["宜居", scores.live],
      ["生活配套", scores.life],
      ["可签约", scores.sign],
    ];
    return '<div class="bars">' + rows.map(function (row) {
      var width = Math.max(0, Math.min(100, row[1]));
      return '<div class="bar"><span>' + row[0] + '</span><span class="track"><i style="width:' + width.toFixed(1) + '%"></i></span><span>' + row[1].toFixed(0) + '</span></div>';
    }).join("") + "</div>";
  }

  function list(items) {
    return "<ul>" + items.map(function (item) { return "<li>" + esc(item) + "</li>"; }).join("") + "</ul>";
  }

  function card(item, alt) {
    var listing = item.listing;
    var station = listing.nearest_metro || "未知";
    var sourceText = window.CaoluScore.STATION_SOURCE_TEXT[listing.station_source] || listing.station_source || "未知";
    var tags = (listing.tags || []).slice(0, 8).map(function (tag) {
      return '<span class="chip">' + esc(tag) + "</span>";
    }).join("");
    var notes = item.notes && item.notes.length
      ? "<details><summary>口径和站点说明</summary>" + list(item.notes) + "</details>"
      : "";
    return ''
      + '<article class="card' + (alt ? " alt" : "") + '" data-testid="result-card" data-id="' + esc(listing.listing_id) + '">'
      + '<div class="card-head">'
      + '<div class="rank">' + (alt ? "备" : item.rank) + "</div>"
      + '<div class="who"><h3>' + esc(listing.community || listing.title) + "</h3>"
      + "<p>" + esc(listing.title || "") + "</p></div>"
      + '<div class="total"><b>' + item.scores.total.toFixed(1) + '</b><span>综合分</span></div>'
      + "</div>"
      + (item.pinned ? '<p class="pin">你勾选过的房源</p>' : "")
      + '<div class="chips">'
      + '<span class="chip">' + esc(listing.source) + " · " + esc(listing.brand || "") + "</span>"
      + '<span class="chip">' + esc(listing.type_group) + " · " + esc(listing.layout || "") + "</span>"
      + '<span class="chip">' + esc(station) + "</span>"
      + "</div>"
      + '<ul class="facts">'
      + "<li><strong>租金</strong> " + esc(item.price_line) + "</li>"
      + "<li><strong>面积</strong> " + esc(item.area_line) + "</li>"
      + "<li><strong>地铁</strong> " + esc(station) + "。站点来源：" + esc(sourceText) + "。</li>"
      + "<li><strong>房屋</strong> " + esc(listing.floor || "楼层未写") + " · 朝向 " + esc(listing.orientation || "未写")
      + (listing.availability_status ? " · " + esc(listing.availability_status) : "")
      + (listing.move_in ? " · " + esc(listing.move_in) : "") + "</li>"
      + "<li><strong>采集</strong> " + esc(item.capture_line) + " · 编号 " + esc(listing.listing_id) + "</li>"
      + "</ul>"
      + (tags ? '<div class="chips">' + tags + "</div>" : "")
      + bars(item.scores)
      + '<div class="split"><div class="box good" data-testid="pros"><h4>这个房子好在哪</h4>' + list(item.pros) + '</div>'
      + '<div class="box bad" data-testid="cons"><h4>不足在哪</h4>' + list(item.cons) + "</div></div>"
      + lifeBlock(item)
      + notes
      + '<a class="out" href="' + esc(listing.listing_url) + '" target="_blank" rel="noopener noreferrer">打开原始房源页</a>'
      + '<span class="url">' + esc(listing.listing_url) + "</span>"
      + "</article>";
  }

  function lifeBlock(item) {
    var good = item.life_pros && item.life_pros.length ? item.life_pros : ["没有特别突出的生活配套。"];
    var bad = item.life_cons && item.life_cons.length ? item.life_cons : ["没查到明显短板（只看能核实的几项）。"];
    var subs = item.life_subs || {};
    var label = window.CaoluScore.LIFE_LABEL;
    var chips = window.CaoluScore.LIFE_KEYS.map(function (key) {
      var value = subs[key];
      return '<span class="chip' + (value == null ? " muted" : "") + '">' + esc(label[key]) + " " + (value == null ? "未核实" : Math.round(value)) + "</span>";
    }).join("");
    return '<div class="life" data-testid="life"><h4>生活配套 ' + item.scores.life.toFixed(0) + ' 分</h4><div class="chips">' + chips + "</div>"
      + '<div class="split"><div class="box good" data-testid="life-pros"><h4>生活上好在哪</h4>' + list(good) + "</div>"
      + '<div class="box bad" data-testid="life-cons"><h4>生活上不足在哪</h4>' + list(bad) + "</div></div>"
      + (item.life_notes && item.life_notes.length ? "<details><summary>生活配套的数据来源</summary>" + list(item.life_notes) + "</details>" : "")
      + "</div>";
  }

  function table(rows) {
    var body = rows.map(function (item) {
      var listing = item.listing;
      return "<tr><td>" + item.rank + "</td><td>" + item.scores.total.toFixed(1) + "</td><td>"
        + esc(listing.source) + "</td><td>" + esc(listing.type_group) + "</td><td>"
        + esc(listing.community || "") + "</td><td>" + esc(listing.rent_display) + "</td><td>"
        + esc(listing.area_m2) + "</td><td>" + esc(listing.nearest_metro || "未知") + "</td><td><a href=\""
        + esc(listing.listing_url) + '" target="_blank" rel="noopener noreferrer">原链接</a></td></tr>';
    }).join("");
    return '<div class="table-wrap"><table><thead><tr><th>排名</th><th>综合</th><th>平台</th><th>类型</th><th>小区</th><th>租金</th><th>㎡</th><th>地铁</th><th>来源</th></tr></thead><tbody>'
      + body + "</tbody></table></div>";
  }

  var interestsApi = window.CaoluInterests;
  var interests = interestsApi.loadInterests(window.localStorage);
  var onboard = document.getElementById("onboarding");
  var interestBar = document.getElementById("interest-bar");

  function choiceBox(group, id, label, count) {
    return '<label class="choice"><input type="checkbox" data-group="' + esc(group) + '" data-value="' + esc(id) + '"><span>'
      + esc(label) + (count == null ? "" : "<small>库内 " + count + " 套</small>") + "</span></label>";
  }

  function fillOnboarding() {
    var listings = (data && data.listings) || [];
    var byId = {};
    listings.forEach(function (item) { byId[item.listing_id] = item; });
    var counts = interestsApi.countsFor(listings);
    document.getElementById("sample-listings").innerHTML = interestsApi.SAMPLE_IDS.map(function (id) {
      var item = byId[id];
      if (!item) return "";
      return '<label class="sample"><input type="checkbox" data-group="listingIds" data-value="' + esc(id) + '"><span><b>'
        + esc(item.community) + " · " + esc(item.source) + " · " + esc(item.type_group) + "</b><span>"
        + esc(item.rent_display) + " 元/月 · " + esc(item.area_m2) + "㎡ · " + esc(item.nearest_metro || "站点未知")
        + " · " + esc(item.layout || "") + "</span></span></label>";
    }).join("");
    var blocks = [
      ["你的情况", "身份只改评分权重，不是房源上的标签。勾了多个时，按三口之家、学生、上班族只用最靠前的一个。", interestsApi.PERSONA_OPTIONS.map(function (item) {
        return choiceBox("personas", item.id, item.label, null);
      }).join("")],
      ["生活习惯", "不筛房源，只调「生活配套」这项的权重和需求匹配。配套来自 360 地图、浦东教育局 2026 对口表和公开报道，按小区汇总，查不到的写未核实。", interestsApi.LIFE_OPTIONS.map(function (item) {
        return choiceBox("life", item.id, item.label, null);
      }).join("")],
      ["户型", "只勾合租就只留合租；只勾整租或心舍、自如寓、独栋就只留整套。整租和合租都勾等于不限户型。", interestsApi.TYPE_OPTIONS.map(function (item) {
        return choiceBox("types", item.id, item.label, counts.typeCounts[item.id] || 0);
      }).join("")],
      ["朝向", "用房源上的朝向原文。只勾带南的朝向时，需求匹配会按朝南小幅加分；南和北一起勾就是这些朝向都留。", interestsApi.ORIENTATION_OPTIONS.map(function (item) {
        return choiceBox("orientations", item.id, item.label, counts.orientationCounts[item.id] || 0);
      }).join("")],
      ["地铁站", "勾了就只保留这些站。没标站点的不会被算进去。权重仍按身份，不会自动改成「通勤最重要」。", interestsApi.STATION_OPTIONS.map(function (item) {
        return choiceBox("stations", item.id, item.label, counts.stationCounts[item.id] || 0);
      }).join("")],
      ["平台", "只勾一家就只看那一家。两家都勾或都不勾，就一起排，但性价比仍然分开比。", interestsApi.PLATFORM_OPTIONS.map(function (item) {
        return choiceBox("platforms", item.id, item.label, counts.platformCounts[item.id] || 0);
      }).join("")],
      ["预算档", "按展示租金和档位是否重叠。不相邻的两档不会把中间的租金也放进来。数字来自这 244 套。", interestsApi.BUDGET_BANDS.map(function (item) {
        return choiceBox("budgets", item.id, item.label, counts.budgetCounts[item.id] || 0);
      }).join("")],
      ["其他真实标签", "至少要命中一个勾选的标签。标签原文来自房源，没有写的不算有。", interestsApi.AMENITY_TAGS.map(function (tag) {
        return choiceBox("tags", tag, tag, counts.tagCounts[tag] || 0);
      }).join("")],
    ];
    document.getElementById("interest-tags").innerHTML = blocks.map(function (block) {
      return '<section class="group"><h3>' + esc(block[0]) + '</h3><p class="hint">' + esc(block[1]) + '</p><div class="choices">' + block[2] + "</div></section>";
    }).join("");
  }

  function checkedInterests() {
    var next = interestsApi.emptyInterests();
    next.onboarded = true;
    onboard.querySelectorAll("input[type=checkbox]").forEach(function (box) {
      if (!box.checked) return;
      var group = box.getAttribute("data-group");
      if (next[group]) next[group].push(box.getAttribute("data-value"));
    });
    return next;
  }

  function syncChecks() {
    onboard.querySelectorAll("input[type=checkbox]").forEach(function (box) {
      var group = box.getAttribute("data-group");
      var value = box.getAttribute("data-value");
      box.checked = interests[group] && interests[group].indexOf(value) !== -1;
    });
  }

  function interestLabel() {
    var bandName = {};
    interestsApi.BUDGET_BANDS.forEach(function (band) { bandName[band.id] = band.label; });
    var bits = []
      .concat(interests.personas, interests.types, interests.orientations.map(function (item) { return "朝向" + item; }), interests.stations.map(function (item) { return "近" + item; }), interests.platforms)
      .concat(interests.budgets.map(function (id) { return bandName[id] || id; }), interests.tags, interests.life || []);
    if (interests.listingIds.length) bits.push("样例 " + interests.listingIds.length + " 套");
    if (!bits.length) return "当前兴趣：一个都没勾，按默认上班通勤排序。";
    return "当前兴趣：" + bits.join("、") + "。";
  }

  function updateBar() {
    if (!interests.onboarded) {
      interestBar.hidden = true;
      onboard.hidden = false;
      return;
    }
    interestBar.hidden = false;
    document.getElementById("interest-summary").textContent = interestLabel();
  }

  function openOnboarding() {
    syncChecks();
    onboard.hidden = false;
  }

  function render() {
    if (!data || !data.listings) {
      results.innerHTML = '<div class="empty">没有读到房源数据。请确认 data/listings.js 和本页在同一仓库里，并用相对路径打开。</div>';
      return;
    }
    updateBar();
    if (!interests.onboarded) {
      results.innerHTML = '<div class="empty" data-testid="wait-interest">先勾选兴趣。可以一个都不勾，再点「先不选，看全部」。</div>';
      return;
    }
    var composed = interestsApi.compose(readNeed(), interests);
    var result = window.CaoluScore.recommend(data.listings, composed.need, 5);
    result = interestsApi.finalize(result, composed, data.listings);
    var noteHtml = (result.interest_notes || []).map(function (item) { return "<p>" + esc(item) + "</p>"; }).join("");
    var html = '<div class="summary" data-testid="summary"><p class="kicker">这次怎么理解</p><p>' + esc(result.summary) + "</p><p>权重："
      + esc(window.CaoluScore.formatWeights(result.weights)) + "</p><p data-testid=\"matched\">硬过滤并套用兴趣后 "
      + result.matched_count + " 套 / 库内 " + data.listings.length + " 套。不同平台的综合分可以一起排序，但性价比从未把自如和贝壳放进同一组。</p>"
      + noteHtml + "</div>";
    if (result.removed_pins && result.removed_pins.length) {
      html += '<div class="summary"><p class="kicker">勾过但这次没出现</p><p>' + result.removed_pins.map(function (item) {
        return esc(item.community) + "（" + esc(item.listing_id) + "，" + esc(item.rent_display) + " 元）";
      }).join("、") + " 已经勾过，但过不了当前预算、面积、站点或标签，所以不放进结果。</p></div>";
    }
    if (!result.matched_count) {
      html += '<div class="empty" data-testid="empty"><p class="tagline">没有套上这些条件的房源</p><p>' + esc(result.empty_hint)
        + "</p><p>已知缺口：贝壳不是页面宣称总量的完整抓取；链家独立网站没有采集；贝壳上的 9 号线金海路筛选实际打开的是 12 号线，范围内 0 套。</p></div>";
    } else {
      result.top.forEach(function (item) { html += card(item, false); });
      if (result.alternatives.length) {
        html += '<div class="summary"><p class="kicker">整套备选</p><p>前几名都是合租，而你没有说只要合租。下面补上同样通过硬过滤的整套，避免推荐看起来只有单间。</p></div>';
        result.alternatives.forEach(function (item) { html += card(item, true); });
      }
      html += "<h2>前 " + result.table.length + " 名</h2>" + table(result.table);
    }
    results.innerHTML = html;
  }

  var presets = {
    work: { need: "上班族，希望通勤方便", budget: "", platform: "全部", area: "" },
    metro: { need: "上班族，近地铁，通勤最重要", budget: "", platform: "全部", area: "" },
    student: { need: "学生，预算紧，可以合租", budget: "3000", platform: "全部", area: "" },
    family: { need: "三口之家，整租两居", budget: "8000", platform: "全部", area: "" },
    gutang: { need: "整租，近顾唐路", budget: "5000", platform: "全部", area: "" },
  };

  document.querySelectorAll("[data-preset]").forEach(function (button) {
    button.addEventListener("click", function () {
      var preset = presets[button.getAttribute("data-preset")];
      document.getElementById("need").value = preset.need;
      document.getElementById("budget-max").value = preset.budget;
      document.getElementById("budget-min").value = "";
      document.getElementById("platform").value = preset.platform;
      areaMode.value = "";
      document.getElementById("area-value").value = "";
      area2.value = "";
      syncArea();
      render();
      results.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    render();
  });
  form.addEventListener("reset", function () {
    window.setTimeout(function () {
      syncArea();
      render();
    }, 0);
  });
  areaMode.addEventListener("change", syncArea);
  document.getElementById("interest-apply").addEventListener("click", function () {
    interests = checkedInterests();
    interestsApi.saveInterests(window.localStorage, interests);
    onboard.hidden = true;
    render();
  });
  document.getElementById("interest-skip").addEventListener("click", function () {
    interests = interestsApi.emptyInterests();
    interests.onboarded = true;
    interestsApi.saveInterests(window.localStorage, interests);
    onboard.hidden = true;
    render();
  });
  document.getElementById("interest-edit").addEventListener("click", openOnboarding);
  fillOnboarding();

  var counts = (data && data.meta && data.meta.counts) || {};
  var captures = (data && data.meta && data.meta.captures) || [];
  document.getElementById("stats").innerHTML = [
    ["244", "在库房源"],
    [String(counts.ziroom || 81), "自如 · 12 月 2 日"],
    [String(counts.beike || 163), "贝壳 · 12 月 3 日"],
    ["3 站", "顾唐路优先"],
  ].map(function (item) {
    return '<div class="stat"><b>' + esc(item[0]) + "</b><span>" + esc(item[1]) + "</span></div>";
  }).join("");
  if (data && data.listings && data.listings.length !== 244) {
    document.getElementById("stats").insertAdjacentHTML("beforeend", '<div class="stat"><b>!</b><span>数据不是 244 套，请检查 listings</span></div>');
  }

  var urls = (data && data.meta && data.meta.urls) || {};
  var captureText = captures.map(function (item) {
    return esc(item.source) + " " + esc(item.captured_at_asia_shanghai) + "，" + esc(item.n) + " 套";
  }).join("；");
  document.getElementById("footer").innerHTML = "<p><strong>课程作业声明：</strong>这些挂牌只为这门课公开。数据来自自如和贝壳，禁止用于商业用途，也不表示得到平台授权转载。请不要把本页当成自如或贝壳的官方查询。</p>"
    + "<p>采集时间（北京时间）：" + (captureText || "自如 2026-12-02 23:39–23:53；贝壳 2026-12-03 00:41–00:55") + "。</p>"
    + "<p>" + (urls.ziroom_search ? '<a href="' + esc(urls.ziroom_search) + '">自如搜索「曹路」</a> · ' : "")
    + (urls.beike_caolu ? '<a href="' + esc(urls.beike_caolu) + '">贝壳曹路列表</a> · ' : "")
    + (urls.shanghai_gov_guide ? '<a href="' + esc(urls.shanghai_gov_guide) + '">学校交通的公开指引</a> · ' : "")
    + '<a href="agent-pack/README.md">扣子课程包说明</a></p>';

  syncArea();
  syncChecks();
  render();
})();
