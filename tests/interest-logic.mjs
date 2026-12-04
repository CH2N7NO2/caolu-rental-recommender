/* 兴趣选择的逻辑测试。不打开浏览器，直接调用页面用的同一套脚本。 */
import fs from "fs";
import assert from "assert";

const scoreMod = await import("../js/scoring.js");
const interestMod = await import("../js/interests.js");
const score = scoreMod.default;
const interestsApi = interestMod.default;
const raw = fs.readFileSync(new URL("../agent-pack/knowledge/listings.json", import.meta.url), "utf8");
const data = JSON.parse(raw);
const listings = data.listings;
score.setAmenities(JSON.parse(fs.readFileSync(new URL("../agent-pack/knowledge/amenities.json", import.meta.url), "utf8")));

const failures = [];
function check(name, fn) {
  try {
    fn();
    console.log("通过  " + name);
  } catch (error) {
    failures.push(name + "：" + error.message);
    console.log("失败  " + name + "：" + error.message);
  }
}

function run(text, interests, form) {
  const need = score.buildNeed(Object.assign({ text: text || "" }, form || {}));
  const composed = interestsApi.compose(need, interests);
  if (composed.conflict) {
    return { composed, result: interestsApi.finalize({ results: [], matched_count: 0, empty_hint: "", alternatives: [] }, composed, listings) };
  }
  const ranked = score.recommend(listings, composed.need, 5);
  return { composed, result: interestsApi.finalize(ranked, composed, listings) };
}

check("库内正好 244 套，样例编号都在", function () {
  assert.strictEqual(listings.length, 244);
  const ids = new Set(listings.map(function (item) { return item.listing_id; }));
  interestsApi.SAMPLE_IDS.forEach(function (id) { assert.ok(ids.has(id), id); });
});

check("全不选不过滤，默认权重，244 套", function () {
  const { result } = run("", interestsApi.emptyInterests());
  assert.strictEqual(result.matched_count, 244);
  assert.strictEqual(result.profile, "default");
  assert.ok(Math.abs(result.weights.commute - 0.27) < 1e-9);
});

check("学生 + 合租 + 自如 + 2000及以下", function () {
  const { result } = run("", {
    types: ["合租"],
    personas: ["学生"],
    platforms: ["自如"],
    budgets: ["le2000"],
  });
  assert.ok(result.matched_count > 0);
  assert.strictEqual(result.profile, "student");
  assert.ok(Math.abs(result.weights.value - 0.35) < 1e-9);
  result.results.forEach(function (item) {
    assert.strictEqual(item.listing.source, "自如");
    assert.strictEqual(item.listing.type_group, "合租");
    assert.ok(Number(item.listing.rent_low) <= 2000);
  });
});

check("三口之家 + 整租 + 6000–8000，且权重大于合租学生档", function () {
  const { result } = run("", {
    types: ["整租"],
    personas: ["三口之家"],
    budgets: ["6000-8000"],
  });
  assert.ok(result.matched_count > 0);
  assert.strictEqual(result.profile, "family");
  result.results.forEach(function (item) {
    assert.notStrictEqual(item.listing.type_group, "合租");
    const layout = item.listing.layout || "";
    const matched = layout.match(/(\d+)\s*[室居]/);
    assert.ok(matched && Number(matched[1]) >= 2);
    assert.ok(Number(item.listing.rent_low) <= 8000);
    assert.ok(Number(item.listing.rent_high) >= 6000);
  });
});

check("上班族 + 近顾唐路只留顾唐路，权重仍是默认档", function () {
  const { result } = run("", { personas: ["上班族"], stations: ["顾唐路"] });
  assert.strictEqual(result.matched_count, 41);
  assert.strictEqual(result.profile, "default");
  result.results.forEach(function (item) {
    assert.strictEqual(item.listing.nearest_metro, "顾唐路");
  });
});

check("精装标签每条都真有精装", function () {
  const { result } = run("", { tags: ["精装"] });
  assert.strictEqual(result.matched_count, 105);
  result.results.forEach(function (item) {
    assert.ok((item.listing.tags || []).join(" ").indexOf("精装") !== -1);
  });
});

check("不相邻预算档不放进中间租金", function () {
  const { result } = run("", { budgets: ["le2000", "ge8000"] });
  assert.ok(result.matched_count > 0);
  result.results.forEach(function (item) {
    const low = Number(item.listing.rent_low);
    const high = Number(item.listing.rent_high);
    const lowBand = low <= 2000;
    const highBand = high >= 8000;
    assert.ok(lowBand || highBand, item.listing.listing_id + " " + low);
    assert.ok(!(low > 2000 && high < 8000));
  });
  const rents = result.results.map(function (item) { return Number(item.listing.rent_low); });
  assert.ok(rents.some(function (rent) { return rent <= 2000; }));
  assert.ok(rents.some(function (rent) { return rent >= 8000; }));
  assert.ok(!rents.some(function (rent) { return rent > 2000 && rent < 8000; }) || result.results.some(function (item) {
    return Number(item.listing.rent_high) >= 8000 && Number(item.listing.rent_low) > 2000;
  }));
});

check("兴趣要整租，这句话要合租，结果为空并说明冲突", function () {
  const { result } = run("只看合租", { types: ["整租"] });
  assert.strictEqual(result.matched_count, 0);
  assert.ok(result.empty_hint.indexOf("没有交集") !== -1);
});

check("兴趣 2000及以下再加筛选上限 1500，只留更低的", function () {
  const wide = run("", { budgets: ["le2000"] }).result.matched_count;
  const { result } = run("", { budgets: ["le2000"] }, { budgetMax: "1500" });
  assert.ok(result.matched_count > 0);
  assert.ok(result.matched_count < wide);
  result.results.forEach(function (item) {
    assert.ok(Number(item.listing.rent_low) <= 1500);
  });
});

check("勾选样例房源会排到前面；预算挡掉后会记为未出现", function () {
  const shown = run("", { listingIds: ["809374106"] }).result;
  assert.strictEqual(shown.results[0].listing.listing_id, "809374106");
  assert.strictEqual(shown.results[0].pinned, true);
  const hidden = run("", { listingIds: ["809374106"], budgets: ["ge8000"] }).result;
  assert.ok(hidden.results.every(function (item) { return item.listing.listing_id !== "809374106"; }));
  assert.ok(hidden.removed_pins.some(function (item) { return item.listing_id === "809374106"; }));
});

check("多个身份只用优先级更高的三口之家", function () {
  const { result, composed } = run("", { personas: ["学生", "三口之家", "上班族"] });
  assert.strictEqual(result.profile, "family");
  assert.ok(composed.notes.some(function (item) { return item.indexOf("三口之家") !== -1; }));
});

check("筛选栏写了上班族时，兴趣里的学生不覆盖权重", function () {
  const { result } = run("上班族，希望通勤方便", { personas: ["学生"] });
  assert.strictEqual(result.profile, "default");
});

check("朝向只留北，并和面积至少 10 平一起收窄", function () {
  const { result } = run("", { orientations: ["北"], types: ["合租"] }, { areaMode: "atleast", areaValue: "10" });
  assert.ok(result.matched_count > 0);
  assert.ok(result.matched_count < 57);
  result.results.forEach(function (item) {
    assert.strictEqual(item.listing.orientation, "北");
    assert.strictEqual(item.listing.type_group, "合租");
    assert.ok(Number(item.listing.area_m2) >= 9.5);
  });
});

check("只勾朝南时需求匹配会加朝南", function () {
  const { composed, result } = run("", { orientations: ["南"] });
  assert.strictEqual(composed.need.want_south, "soft");
  assert.ok(result.matched_count > 0);
  result.results.forEach(function (item) { assert.strictEqual(item.listing.orientation, "南"); });
});

check("全选有定义的结果：三口之家优先，未知站和不合标签的去掉", function () {
  const all = {
    onboarded: true,
    types: interestsApi.TYPE_OPTIONS.map(function (item) { return item.id; }),
    stations: interestsApi.STATION_OPTIONS.map(function (item) { return item.id; }),
    personas: interestsApi.PERSONA_OPTIONS.map(function (item) { return item.id; }),
    platforms: interestsApi.PLATFORM_OPTIONS.map(function (item) { return item.id; }),
    budgets: interestsApi.BUDGET_BANDS.map(function (item) { return item.id; }),
    tags: interestsApi.AMENITY_TAGS.slice(),
    orientations: interestsApi.ORIENTATION_OPTIONS.map(function (item) { return item.id; }),
    listingIds: [],
  };
  const { result, composed } = run("", all);
  assert.strictEqual(result.profile, "family");
  assert.ok(result.matched_count > 0);
  assert.ok(result.matched_count < 244);
  assert.ok(composed.notes.some(function (item) { return item.indexOf("三口之家") !== -1; }));
  result.results.forEach(function (item) {
    assert.notStrictEqual(item.listing.type_group, "合租");
    const layout = item.listing.layout || "";
    const matched = layout.match(/(\d+)\s*[室居]/);
    assert.ok(matched && Number(matched[1]) >= 2);
    assert.ok(["顾唐路", "民雷路", "曹路"].indexOf(item.listing.nearest_metro) !== -1);
    const blob = (item.listing.tags || []).join(" ");
    assert.ok(interestsApi.AMENITY_TAGS.some(function (tag) { return blob.indexOf(tag) !== -1; }));
  });
});

check("返回的前几名带有好在哪和不足", function () {
  const { result } = run("", { personas: ["学生"], types: ["合租"], budgets: ["le2000"] });
  assert.ok(result.top[0].pros.length > 0);
  assert.ok(result.top[0].cons.length > 0);
  assert.ok(result.top[0].price_line.indexOf("季付") !== -1 || result.top[0].price_line.indexOf("展示月租") !== -1);
});

if (failures.length) {
  console.log("\n失败 " + failures.length + " 项");
  process.exit(1);
}
console.log("\n逻辑测试全部通过");
