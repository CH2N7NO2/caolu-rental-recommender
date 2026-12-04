/* v2 生活配套的逻辑测试：权重、新身份、解释文字，以及网页 JS 与 recommend.py 的分数逐套一致。 */
import fs from "fs";
import assert from "assert";
import { execFileSync } from "child_process";

const score = (await import("../js/scoring.js")).default;
const interestsApi = (await import("../js/interests.js")).default;
const data = JSON.parse(fs.readFileSync(new URL("../agent-pack/knowledge/listings.json", import.meta.url), "utf8"));
const amen = JSON.parse(fs.readFileSync(new URL("../agent-pack/knowledge/amenities.json", import.meta.url), "utf8"));
score.setAmenities(amen);
const listings = data.listings;
const root = new URL("..", import.meta.url).pathname;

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
function run(text, interests) {
  const need = score.buildNeed({ text: text || "" });
  const composed = interestsApi.compose(need, Object.assign({ onboarded: true }, interests || {}));
  const ranked = score.recommend(listings, composed.need, 5);
  return interestsApi.finalize(ranked, composed, listings);
}
function avg(rows, key, n) {
  const vals = rows.slice(0, n).map(function (item) { return item.life_subs[key]; }).filter(function (v) { return v !== null; });
  return vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
}

check("每个小区都有配套记录，分项都在 0–100 或为 null", function () {
  const names = new Set(listings.map(function (item) { return item.community; }));
  assert.strictEqual(Object.keys(amen.communities).length, names.size);
  names.forEach(function (name) { assert.ok(amen.communities[name], name); });
  Object.values(amen.communities).forEach(function (rec) {
    score.LIFE_KEYS.forEach(function (key) {
      const v = rec.scores[key];
      assert.ok(v === null || v === undefined || (v >= 0 && v <= 100), rec.community + " " + key);
    });
  });
});

check("网页数据 data/amenities.js 与知识库 JSON 一致", function () {
  const raw = fs.readFileSync(new URL("../data/amenities.js", import.meta.url), "utf8");
  const parsed = JSON.parse(raw.slice("window.CAOLU_AMENITIES = ".length).trim().replace(/;$/, ""));
  assert.deepStrictEqual(parsed, amen);
});

check("六项权重：每档合计 100，学生性价比仍 35%，三口之家需求匹配仍 30%", function () {
  Object.keys(score.WEIGHT_TABLE).forEach(function (key) {
    const row = score.WEIGHT_TABLE[key];
    assert.strictEqual(row.length, 6);
    assert.strictEqual(row.reduce(function (a, b) { return a + b; }, 0), 100, key);
  });
  assert.ok(Math.abs(score.normalizeWeights(score.WEIGHT_TABLE.student).value - 0.35) < 1e-9);
  assert.ok(Math.abs(score.normalizeWeights(score.WEIGHT_TABLE.family).fit - 0.30) < 1e-9);
  assert.ok(Math.abs(score.normalizeWeights(score.WEIGHT_TABLE.default).life - 0.10) < 1e-9);
});

check("生活需求不筛房源：只勾「不做饭」仍是 244 套，生活配套权重 18/108", function () {
  const result = run("", { life: ["不做饭"] });
  assert.strictEqual(result.matched_count, 244);
  assert.ok(Math.abs(result.weights.life - 18 / 108) < 1e-9, String(result.weights.life));
  assert.ok(result.need.no_cook);
});

check("新身份「不做饭/上班族」：前 10 名的外卖密度均值不低于默认排序", function () {
  const base = run("", { personas: ["上班族"] });
  const nocook = run("", { personas: ["上班族"], life: ["不做饭"] });
  assert.ok(avg(nocook.results, "food", 10) >= avg(base.results, "food", 10) - 1e-9);
  const text = nocook.top[0].life_pros.concat(nocook.top[0].life_cons).join(" ");
  assert.ok(/餐饮|快餐/.test(text), text);
});

check("新身份「有电动车」：前 10 名有小区级充电证据的比例不低于默认", function () {
  function share(rows) {
    return rows.slice(0, 10).filter(function (item) { return item.life_subs.ebike === 85; }).length;
  }
  assert.ok(share(run("", { life: ["电动车"] }).results) >= share(run("", {}).results));
  const top = run("有电动车", {}).top[0];
  assert.ok(/电动|充电/.test(top.life_pros.concat(top.life_cons).join(" ")));
});

check("新身份「三口之家 + 学区」：每张卡都写学区（对口或未核实）", function () {
  const result = run("三口之家，整租两居，孩子上学要学区", {});
  assert.strictEqual(result.profile, "family");
  assert.ok(result.need.want_school && !result.need.student);
  result.top.forEach(function (item) {
    const text = item.life_pros.concat(item.life_cons).join(" ");
    assert.ok(text.indexOf("学区") !== -1 || text.indexOf("对口") !== -1, item.listing.community + "：" + text);
  });
});

check("新身份「学生 + 共享单车」：解释里写到站点距离和共享单车", function () {
  const result = run("学生，预算紧，骑共享单车去地铁", {});
  assert.strictEqual(result.profile, "student");
  const withBike = result.top.filter(function (item) { return item.life_subs.bike !== null; });
  assert.ok(withBike.length > 0);
  withBike.forEach(function (item) {
    assert.ok(item.life_pros.concat(item.life_cons).join(" ").indexOf("共享单车") !== -1, item.listing.community);
  });
});

check("需求匹配的生活加减分有上限 ±15", function () {
  const need = score.buildNeed({ text: "三口之家，不做饭，有电动车，骑共享单车，要学区，常去菜场，带老人要近医院" });
  listings.forEach(function (listing) {
    const life = score.lifeScore(listing, need);
    assert.ok(Math.abs(life.fit.delta) <= 15 + 1e-9);
  });
});

check("定位不到的公寓：周边分项为 null，不编数字，并写明原因", function () {
  const rec = amen.communities["静雅公寓"];
  assert.ok(rec && rec.coords === null);
  assert.strictEqual(rec.scores.food, null);
  const listing = listings.find(function (item) { return item.community === "静雅公寓"; });
  const life = score.lifeScore(listing, score.buildNeed({ text: "不做饭" }));
  assert.ok(life.notes.join(" ").indexOf("没能定位") !== -1);
  assert.ok(life.cons.join(" ").indexOf("没能定位") !== -1);
});

function pyRun(args) {
  const out = execFileSync("python3", ["recommend.py", "--json"].concat(args), { cwd: root, encoding: "utf8" });
  return JSON.parse(out);
}
[
  ["默认", "", ""],
  ["三口之家学区", "三口之家，整租两居，预算8000，要学区", ""],
  ["学生单车", "学生，预算紧，骑共享单车", ""],
  ["上班不做饭电动车", "上班族", "不做饭,电动车"],
].forEach(function (row) {
  check("网页 JS 与 recommend.py 逐套分数一致：" + row[0], function () {
    const py = pyRun(["--need", row[1]].concat(row[2] ? ["--life", row[2]] : []));
    const need = score.buildNeed({ text: row[1] });
    row[2].split(",").filter(Boolean).forEach(function (id) {
      interestsApi.LIFE_OPTIONS.forEach(function (opt) { if (opt.id === id) need[opt.flag] = true; });
    });
    const js = score.recommend(listings, need, 5);
    assert.strictEqual(py.matched_count, js.matched_count);
    js.results.forEach(function (item, index) {
      const p = py.results[index];
      assert.strictEqual(p.listing_id, item.listing.listing_id, "排名 " + (index + 1));
      ["commute", "value", "fit", "live", "life", "sign", "total"].forEach(function (key) {
        assert.ok(Math.abs(p.scores[key] - item.scores[key]) < 1e-6, item.listing.listing_id + " " + key + " " + p.scores[key] + " vs " + item.scores[key]);
      });
    });
  });
});

if (failures.length) {
  console.log("\n失败 " + failures.length + " 项");
  process.exit(1);
}
console.log("\n生活配套测试全部通过");
