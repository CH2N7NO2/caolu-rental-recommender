/* 用本机 Chrome 打开本地静态页，按测试用例点击并截图。 */
import { createRequire } from "module";
import fs from "fs";
import path from "path";
import assert from "assert";

const require = createRequire("/tmp/pw/package.json");
const puppeteer = require("puppeteer-core");

const base = process.env.CAOLU_BASE || "http://127.0.0.1:8765/index.html";
const shotDir = path.resolve("course-report/images");
fs.mkdirSync(shotDir, { recursive: true });

const failures = [];
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(function () { console.log("通过  " + name); })
    .catch(function (error) {
      failures.push(name + "：" + error.message);
      console.log("失败  " + name + "：" + error.message);
    });
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(shotDir, name), fullPage: false });
}

async function shotBox(page, selector, name) {
  const el = await page.$(selector);
  assert.ok(el, "找不到 " + selector);
  await el.screenshot({ path: path.join(shotDir, name) });
}

async function checkBox(page, group, value) {
  const box = await page.$('input[data-group="' + group + '"][data-value="' + value + '"]');
  assert.ok(box, group + "=" + value);
  await box.click();
}

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--lang=zh-CN"],
  defaultViewport: { width: 1280, height: 900 },
});

try {
  const page = await browser.newPage();
  await page.goto(base, { waitUntil: "networkidle0" });
  await page.evaluate(function () { localStorage.clear(); });
  await page.reload({ waitUntil: "networkidle0" });

  await check("TC1 首次访问出现引导句，且还没写入兴趣", async function () {
    await page.waitForSelector("#interest-lead");
    const lead = await page.$eval("#interest-lead", function (el) { return el.textContent.trim(); });
    assert.strictEqual(lead, "下面这些房源 / 其他标签你所感兴趣的是哪些，可以打勾选择");
    const hidden = await page.$eval("#onboarding", function (el) { return el.hidden; });
    assert.strictEqual(hidden, false);
    const stored = await page.evaluate(function () { return localStorage.getItem("caolu-interests-v1"); });
    assert.strictEqual(stored, null);
    const waiting = await page.$eval("[data-testid=wait-interest]", function (el) { return el.textContent; });
    assert.ok(waiting.indexOf("先勾选兴趣") !== -1);
    await shot(page, "01-onboarding.png");
  });

  await check("TC2 勾选学生档兴趣后能看到选项", async function () {
    await checkBox(page, "personas", "学生");
    await checkBox(page, "types", "合租");
    await checkBox(page, "platforms", "自如");
    await checkBox(page, "budgets", "le2000");
    const checked = await page.$$eval("input[type=checkbox]:checked", function (nodes) { return nodes.length; });
    assert.ok(checked >= 4);
    await shot(page, "02-interests-checked.png");
  });

  await check("TC3 学生档结果被过滤，并写出好在哪和不足", async function () {
    await page.click("#interest-apply");
    await page.waitForSelector("[data-testid=result-card]");
    const matched = await page.$eval("[data-testid=matched]", function (el) { return el.textContent; });
    const count = Number((matched.match(/(\d+)\s*套/) || [])[1]);
    assert.ok(count > 0 && count < 244, "套数 " + count);
    const summary = await page.$eval("[data-testid=summary]", function (el) { return el.textContent; });
    assert.ok(summary.indexOf("学生或预算紧") !== -1, summary);
    assert.ok(summary.indexOf("只要合租") !== -1, summary);
    const pros = await page.$eval("[data-testid=pros]", function (el) { return el.textContent; });
    const cons = await page.$eval("[data-testid=cons]", function (el) { return el.textContent; });
    assert.ok(pros.indexOf("这个房子好在哪") !== -1);
    assert.ok(cons.indexOf("不足在哪") !== -1);
    assert.ok(pros.length > 12 && cons.length > 8);
    const sources = await page.$$eval("[data-testid=result-card]", function (nodes) {
      return nodes.map(function (node) { return node.innerText; });
    });
    sources.forEach(function (text) {
      assert.ok(text.indexOf("自如") !== -1);
      assert.ok(text.indexOf("合租") !== -1);
    });
    await page.evaluate(function () {
      document.querySelector("[data-testid=result-card]").scrollIntoView({ block: "start" });
    });
    await shot(page, "03-student-results.png");
    await shotBox(page, "[data-testid=result-card]", "03-student-card.png");
  });

  await check("TC4 三口之家另一套兴趣，结果和身份都变了", async function () {
    await page.click("#interest-edit");
    await page.waitForSelector("#onboarding:not([hidden])");
    await page.evaluate(function () {
      document.querySelectorAll("#onboarding input[type=checkbox]").forEach(function (box) { box.checked = false; });
    });
    await checkBox(page, "personas", "三口之家");
    await checkBox(page, "types", "整租");
    await checkBox(page, "budgets", "6000-8000");
    await page.click("#interest-apply");
    await page.waitForSelector("[data-testid=result-card]");
    const summary = await page.$eval("[data-testid=summary]", function (el) { return el.textContent; });
    assert.ok(summary.indexOf("三口之家") !== -1, summary);
    const cards = await page.$$eval("[data-testid=result-card]", function (nodes) {
      return nodes.map(function (node) { return node.innerText; });
    });
    assert.ok(cards.length > 0);
    cards.forEach(function (text) {
      assert.ok(text.indexOf("合租") === -1 || text.indexOf("整租") !== -1 || text.indexOf("心舍") !== -1 || text.indexOf("自如寓") !== -1 || text.indexOf("独栋") !== -1);
      assert.ok(text.indexOf("这个房子好在哪") !== -1);
    });
    await page.evaluate(function () {
      document.querySelector("[data-testid=result-card]").scrollIntoView({ block: "start" });
    });
    await shot(page, "04-family-results.png");
    await shotBox(page, "[data-testid=result-card]", "04-family-card.png");
  });

  await check("TC5 刷新后是回归用户，不再强迫第一次引导", async function () {
    await page.reload({ waitUntil: "networkidle0" });
    const hidden = await page.$eval("#onboarding", function (el) { return el.hidden; });
    assert.strictEqual(hidden, true);
    const bar = await page.$eval("#interest-summary", function (el) { return el.textContent; });
    assert.ok(bar.indexOf("三口之家") !== -1, bar);
    assert.ok(bar.indexOf("整租") !== -1, bar);
    await shot(page, "05-returning-user.png");
  });

  await check("TC6 兴趣与自然语言冲突时页面说明筛空", async function () {
    await page.$eval("#need", function (el) { el.value = "只看合租"; });
    await page.click("#filters button.primary");
    await page.waitForSelector("[data-testid=empty]");
    const empty = await page.$eval("[data-testid=empty]", function (el) { return el.textContent; });
    assert.ok(empty.indexOf("没有交集") !== -1, empty);
    const cards = await page.$$("[data-testid=result-card]");
    assert.strictEqual(cards.length, 0);
  });

  await check("TC7 先不选会清空兴趣并回到 244 套", async function () {
    await page.evaluate(function () { localStorage.clear(); });
    await page.reload({ waitUntil: "networkidle0" });
    await page.click("#interest-skip");
    await page.waitForSelector("[data-testid=matched]");
    const matched = await page.$eval("[data-testid=matched]", function (el) { return el.textContent; });
    assert.ok(matched.indexOf("244 套 / 库内 244 套") !== -1, matched);
    const bar = await page.$eval("#interest-summary", function (el) { return el.textContent; });
    assert.ok(bar.indexOf("一个都没勾") !== -1, bar);
    const stored = await page.evaluate(function () { return JSON.parse(localStorage.getItem("caolu-interests-v1")); });
    assert.strictEqual(stored.onboarded, true);
    assert.strictEqual(stored.personas.length, 0);
    assert.strictEqual(stored.types.length, 0);
  });
} finally {
  await browser.close();
}

if (failures.length) {
  console.log("\n失败 " + failures.length + " 项");
  process.exit(1);
}
console.log("\n页面测试全部通过");
