# 曹路对照 · 金海路 2727 号租房推荐

**这是课程作业，不是自如或贝壳的官方网站。房源来自这两家的公开挂牌，只为这门课公开，禁止商业使用，也不表示得到平台授权。** 价格和能否签约都会变，看中之后要打开原始链接核对。

在线页面（合并到 `main` 并且打开 GitHub Pages 之后）：

https://ch2n7no2.github.io/caolu-rental-recommender/

工作地只使用这一处：上海市浦东新区曹路镇金海路 2727 号（上海杉达学院）。范围只限曹路镇和地铁 9 号线东段（曹路、金海路、顾唐路、民雷路），不是全上海，也不是整个浦东。通勤优先级是 **顾唐路 > 民雷路 > 曹路**。顾唐路站 1 号口出站向东约 100 米可到学校（另有说明写约 250 米）。「距某站步行多少米」不是到校门口的距离。

## 页面里有什么

仓库根目录是一个不用构建的静态网站。`index.html` 用相对路径引用 `css/style.css`、`js/scoring.js`、`js/app.js` 和 `data/listings.js`，所以下面两种打开方式都可以：

- GitHub Pages
- 克隆之后直接用浏览器打开 `index.html`（数据写在脚本里，不依赖 `fetch`，双击文件也能跑）

第一次打开会问：「下面这些房源 / 其他标签你所感兴趣的是哪些，可以打勾选择」。可勾的户型、朝向、地铁站、平台、预算档和设施标签都来自这 244 套；学生、上班族、三口之家用来切换评分细则的权重。一个都不勾就按默认上班通勤排序。选择存在这台浏览器的 localStorage 里，下次打开还会用，也可以再改。筛选栏和自然语言只在兴趣范围内再收窄，不能把兴趣悄悄放宽；两边冲突时页面会说明没有交集。

可以筛预算、面积（㎡）、平台（自如 / 贝壳 / 全部），也可以写自然语言，例如「学生，预算紧，可以合租」「三口之家，整租两居」「上班族，近顾唐路」。页面先做硬过滤，再按五个 0–100 分加权排序，并写出这套房好在哪、不足在哪。每条都给出平台、采集时间、原始链接，以及价格口径：自如是季付价、服务费另计；贝壳是展示月租。合租面积多为使用面积，整租多为建筑面积，贝壳则是展示面积。性价比只在同一平台、同一类型里比，优先同站且至少 3 套。

评分和 `recommend.py`、`agent-pack/scoring-rubric.md` 是同一套规则。

## 克隆和命令行

```bash
git clone https://github.com/CH2N7NO2/caolu-rental-recommender.git
cd caolu-rental-recommender
```

打开网页：双击 `index.html`，或者：

```bash
python -m http.server 8000
```

然后访问 http://localhost:8000 。

命令行不需要安装第三方包，读的是 `agent-pack/knowledge/listings.json`（和网页里的 244 套相同）：

```bash
python recommend.py
python recommend.py --need "上班族，预算5000，整租，近顾唐路"
python recommend.py --budget 3000 --need "学生，预算紧，可以合租"
python recommend.py --area 70 --platform 贝壳 --need "三口之家，两居"
python recommend.py --check
```

`--check` 会确认库里是 244 套，并核对评分细则里的两个例子（自如阳光苑民耀路 98 弄、贝壳河滨城市花园）以及预算、合租、顾唐路这些硬过滤。

兴趣逻辑和页面点击测试：

```bash
node tests/interest-logic.mjs
python -m http.server 8765
node tests/browser-site.mjs
```

页面测试会打开本机 Chrome。截图和课程报告在 `course-report/`。

## 上传到扣子

课程包在 `agent-pack/`。不调用外部大模型接口，模型请在扣子里自己选。

1. 打开 [扣子](https://www.coze.cn/)，新建或打开一个智能体。
2. 进入 **资源库 → +资源 → 知识库**。优先把 `agent-pack/knowledge/listings.csv` 建成 **表格知识库**（列里已有 `source`、`listing_url`、`station_source` 等）。表格不合适时再上传 `listings.json`。不要只贴几条样例，也不要手写不存在的房子。
3. 把这个知识库绑到智能体上，检索要能覆盖全部 **244** 条。先前只有自如的 81 套留在 `agent-pack/knowledge/ziroom-only/`，不要拿它覆盖合并库。
4. 把 `agent-pack/system-prompt.md` 的正文贴进系统提示 / 人设。把 `workflow.md` 和 `scoring-rubric.md` 作为工作流说明或附加知识，让模型按步骤过滤、打分、解释。
5. 用中文试一句：「我是上班族，单位在金海路 2727 号，预算 5000，想整租，通勤方便最重要。」回答里应有来源（贝壳或自如）、原始链接、价格口径和通勤解释。没有的房子就说没有。

更细的步骤、模型选择和两家数据的构成，见 `agent-pack/README.md`。

## 数据从哪来

| 来源 | 套数 | 采集时间（北京时间） | 说明 |
| --- | --- | --- | --- |
| 自如 | 81 | 2026-12-02 23:39–23:53 | 在租。月租多为季付价，服务费另计。合租 52、整租 11、心舍 14、自如寓 4 |
| 贝壳找房（含挂在贝壳上、品牌为链家的房源） | 163 | 2026-12-03 00:41–00:55 | 整租 143、独栋公寓 15、合租 5 |

合并后 **244** 套，在 `agent-pack/knowledge/listings.json` 和 `listings.csv`。网页用的 `data/listings.js` 是同一份 JSON，方便双击打开。没有删改价格、面积、链接、标题、小区和站点。跨平台没有能确认是同一套的记录，所以全部保留，不静默合并。

请同时记住这些限制：

- 贝壳曹路检索当时自称大约 249–307 套，翻页到约 6 页后不稳定。这 163 套不是宣称总量的完整抓取。
- 链家独立网站需要另外登录，**没有采集**。贝壳上品牌写成「链家」的挂牌已经收进来。
- 贝壳里 9 号线「金海路」筛选项打开的是 12 号线金海路，范围内 **0** 套。本库两条来源都没有标成 9 号线金海路站的在租房。
- 贝壳年份大多空着，没写的不扣分。步行米数只保留页面上的数字，没有推断。站点若不是房源自己标的（`station_source` 为筛选页或同小区推断），解释里必须按原话说明。
- 自如季付价加服务费，不能和贝壳展示月租直接比贵贱。自如合租使用面积，不能和整租建筑面积或贝壳展示面积直接比单价。

采集过程的说明在 `caolu-rentals/README.md`（自如，12 月 2 日）和 `beike-lianjia/README.md`（贝壳，12 月 3 日）。截图和原始抓取目录没有放进这个公开仓库。

## 打开 GitHub Pages

预期地址：https://ch2n7no2.github.io/caolu-rental-recommender/

仓库 **Settings → Pages → Build and deployment**：

- 想直接从仓库文件发布：Source 选 **Deploy from a branch**，Branch 选 `main`，Folder 选 **`/ (root)`**。根目录有 `.nojekyll`，避免 Jekyll 漏掉文件。
- 想用 Actions：Source 选 **GitHub Actions**。`.github/workflows/pages.yml` 会在推送到 `main` 时把静态文件发布出去。

两种选一种即可。当前这个环境的令牌不能替你改仓库的 Pages 开关，需要仓库管理员点一次。

## 仓库里主要的文件

- `index.html`、`css/`、`js/`、`data/listings.js`：静态网站
- `recommend.py`：命令行
- `agent-pack/`：扣子系统提示、工作流、评分细则和 244 套知识库
- `caolu-rentals/README.md`、`beike-lianjia/README.md`：采集说明
