# 原型词查词补充

> 查一个英文单词时，除目标词本身外，额外查最相近的若干「原型词」（词形还原后的原始词），
> 在同一张卡片分区展示。功能**只对单个单词生效**（短语不生成候选）。
> 思路移植自 `d:/PythonFiles/Python/YouDaoNew/word_prototypes.py` 与 `inflection_rules.py`。

## 一、使用表现

- **划词查词卡片 / 手动查词卡片**：先展示目标词（词 + 音标 + 释义），再以「原型词补充」分区逐条列出原型词（词 + 音标 + 释义/翻译），最多 4 个。
- **复制**：右键主词块或任一原型词块，复制该词条（词 + 音标 + 释义），经 `showCopyTip()` 在右键位置附近弹「已复制」轻提示。
- **发音**：音标仅在**悬停音标文字本身**时发音（不响应整块音标 div）；原型词音标用临时 Audio，不顶掉主词音标缓存。
- **标注快捷键 E/W**：选中单个单词标注且有原型词时，弹「原词 + 原型词」选择面板，点选一条把其查词结果注入批注注释。
- **仅人名意思的词不显示**：若服务端过滤人名释义后目标词无任何有效释义（只剩音标，如 `travers`），两个卡片都不显示该目标词条目（词 + 音标），但仍保留其原型词补充分区；原型词若同样只剩音标（如 `industries` 的候选 `industrie`）也不作为原型词展示。

## 二、整体链路

```
选中单词 / 手动输入
  → GET /api/lookup?word=xxx
      ├─ 主查词：lookupOneCached(word)  ──→ 有道 HTML → parseYoudaoResult()
      └─ 原型词：lookupPrototypes(word)
            ├─ buildPrototypeCandidates(word, 10)  生成并排序候选（纯规则）
            ├─ Promise.all(候选.map(lookupOneCached))  并行查词（复用主缓存/去重）
            └─ hasRealDef 过滤 → 最多取 4 个真实词
  → 返回 { word, phonetic_uk, phonetic_us, definitions, translation, prototypes }
  → 前端 WordCard / ManualWordCard 展示；E/W 走 protoPick 面板
```

主查词与原型词候选**并行**发起，全部经缓存 / 请求去重，单次请求耗时与单词相同，不会拖累前端 10s 超时。

## 三、服务端实现

### 3.1 文件

| 文件 | 职责 |
|------|------|
| `server/wordPrototypes.js` | 纯字符串规则：反向原型推断、相似度、候选排序（可单测） |
| `server/wordPrototypes.test.js` | 18 项单测，覆盖词形还原 / 相似度 / 单词判定 / 候选排序 |
| `server/index.js` 的 `lookupPrototypes()` | 候选并行查词 + 真词过滤 + 原型词缓存 |
| `server/youdaoParser.js` 的 `isPersonNameDef()` | 人名释义过滤（主词与原型词共用同一解析器） |

### 3.2 词形还原规则（`findPrototypes()`）

`findPrototypes(word)` 把原词打头，依次并入各类推断候选，去重保序、还原大小写：

- **名词复数 → 单数**：不规则复数（men→man、children→child 等）、外来词复数（analyses→analysis、data→datum 等）、同形复数（sheep/deer）、`-ves→-f/-fe`、`-es` 去尾、`-ies→-y`、`-s` 去尾 / 去 `s+e`、复合词词头单独还原（passers-by→passer-by）。
- **动词原形**：`-ing` 去尾 + 双写辅音还原 + 去 `e`（dying→die、running→run）、`-ies→-y`（studies→study）、`-es`/`-s` 去尾、`-ied→-y`（studied→study）、`-ed` 还原。
- **形容词原级**：`-ier→-y`（happier→happy）、`-er`/`-est` 还原 + 双写辅音、不规则级（better/best→good）。
- **派生后缀**：剥离 `tion/sion/ment/ness/ity/er/or/ist/ful/less/able/ive/ous/ly/en/ify/ize` 等，`stem` 以 `i` 结尾时补 `y`（如 `...i`→`...y`）。
- **否定前缀**：剥离 `un/in/im/il/ir/dis/non/mis`（unhappy→happy）。

规则是「宁错杀不放漏」：生成的是**候选集**，是否真词由有道查词结果决定。

### 3.3 相似度与排序（`sequenceRatio()` / `buildPrototypeCandidates()`）

- `sequenceRatio(a, b)` 对标 Python `difflib.SequenceMatcher.ratio()`：递归求最长公共连续块（Ratcliff/Obershelp），`ratio = 2 × 匹配字符数 / (len(a)+len(b))`。
- `buildPrototypeCandidates(word, max)`：排除目标词自身，按 **优先级 → 相似度降序 → 生成顺序** 排序后取前 `max` 个。
  - **`-ies → -y` 提权**：`industries→industry`、`studies→study` 这类规则强原型设为最高优先级。原因是 `-y` 形式相似度常低于 `-ie`/`-i` 形式（如 industry 0.78 < industrie 0.84），纯按相似度会把正确的 `y` 形式排在后面，提权保证真词过滤后排最前。
- `isSingleWord(word)`：纯字母或连字符复合词、长度 ≤ 30 才参与；短语直接返回空候选。

### 3.4 并行查词与真词过滤（`lookupPrototypes()`）

- 内部取 10 个候选（多于展示的 4 个）：高相似度的往往是 `studie`/`runn` 这类非词，过滤后真词（study/run）才排得上来。
- `Promise.all` 并行查词，复用主查词缓存 `lookupOneCached()` 与请求去重。
- `hasRealDef(result)` 只认 `definitions` 非空或 `translation` 非空：**仅人名意思被过滤后只剩音标的词（如 `travers`）不算真词**，不进入原型词列表。与主查词的 `hasLookupContent()`（有音标即算有内容）区分，避免影响主词空态判断。
- 结果独立缓存 `prototypeCache`（30 分钟 TTL，上限 `CACHE_MAX_SIZE`），避免原型词再嵌原型词。

### 3.5 响应格式

`GET /api/lookup` 成功时返回：

```json
{
  "word": "industries",
  "phonetic_uk": "/ˈɪndəstriz/",
  "phonetic_us": "/ˈɪndəstriz/",
  "definitions": [
    { "part_of_speech": "n.", "translation": "行业，产业，工业（industry 的复数）" }
  ],
  "translation": "",
  "prototypes": [
    {
      "word": "industry",
      "phonetic_uk": "/ˈɪndəstri/",
      "phonetic_us": "/ˈɪndəstri/",
      "definitions": [ { "part_of_speech": "n.", "translation": "工业，生产制造；行业" } ],
      "translation": ""
    }
  ]
}
```

`prototypes` 在目标词无释义但有原型词时也会返回；短语无 `prototypes`。

## 四、前端实现

### 4.1 展示（`WordCard.vue` / `ManualWordCard.vue`）

- `hasMainDef`：目标词是否有有效释义（`definitions` 非空或 `translation` 非空）。仅人名意思的目标词不显示词条（词 + 音标）。
- `visiblePrototypes`：对 `result.prototypes` 二次过滤，只保留有真实释义的原型词（防缓存残留旧数据），并作为分区显示条件与 `v-for` 数据源。
- `hasPrototypes` / 分区显示：有有效原型词时展示「原型词补充」，主词条目不显示时也能单独成卡。
- 释义列表为两列 grid（`max-content 1fr`）：词性列宽由最宽词性决定、与释义间隔约一个空格，不同词性条目间用虚线分隔。
- 每个词条（主词 / 原型词）由 `div.entry-block` 包裹，右键该块复制词条内容。
- 划词卡片滚轮为边界阻断式：内容可正常滚动，滚到顶/底才阻断穿透到下层文章。

### 4.2 发音（`useWordTts.js`）

- 主词音标走组件级 `audioCache`（`playAudio` / `autoPlayAudio`），关闭自动发音时仍预加载，避免手动点音标播到旧词。
- 原型词音标走 `playWordAudioFor(word, accent)`：按词即时建临时 Audio 播放，播完由浏览器回收，不占用单槽缓存。
- 自动发音开关 `wordAutoPronounce` 存 localStorage，默认关闭、记住上次状态，自动 / 手动查词共用。

### 4.3 标注选择面板（`ArticlePage.vue` 的 `protoPick`）

- `SINGLE_WORD_RE = /^[a-z]+(?:-[a-z]+)?$/`：仅单个单词参与。判词用的 `normalizedSel` 与查词侧 `lookupForAnnotation` 同样剥掉非 `[a-z\s-]` 字符（`intact.` → `intact`），否则带句点的选区会被误判为非单词、不弹面板。
- E/W 创建批注时挂起 `protoPickWait = { annId, word, baseX, baseY }`，等查词结果返回；`maybeOpenPrototypePicker()` 只取与本次标注词一致的结果，命中原型词则弹面板 (`[result, ...result.prototypes]`)，并取消普通自动填充。
- 面板定位与自动查词卡片 / 批注详情卡片共用 `src/utils/floatingCardPos.js` 的 `computeFloatingPos()`（贴边 / **底部放不下一律翻到选区上方** / 上方也不够则贴顶且仍保持 `placeAbove` 箭头朝下，绝不退回底部被裁切；翻上时按 `anchorPad ≈ 1.6×字号` 额外让出锚点整行，不压住被标注单词）：基准点 `baseX/baseY` 在 `createAnnotation()` 清空选区前从选区矩形取好（与自动查词卡片同源的选词位置），首帧用估算高度、渲染后用真实尺寸二次校正。
- 查词结果可能早于批注 id 返回，故 `createAnnotation()` 返回新批注 id，并在 Promise 完成后主动再判一次，解决竞态。
- 面板出现时立即 `closeWordCard()` + `closeAnnotationCard()` 收起自动查词卡片与批注卡片；`useAnnotations` 的 `shouldShowCard` 门控阻止 `createAnnotation()` 的延迟弹批注卡片抢在面板上。
- 取消本次标注：面板 `pending` 为 true（等待点选）时，点面板外任意处（document `mousedown` 捕获阶段 `onProtoPickOutside`）、点面板 ✕、按 Esc 三者一致，均走 `cancelPrototypePick()` 删除 E/W 刚建的空批注（正文 + 数据库，当作这次标注没发生）；点选注入前先清 `pending`，避免注入后点面板外误删。点选条目走 `injectPrototypePick()` → `buildNoteFromLookup()` 注入批注，随后延时 100ms（等 note 更新触发正文 `.annotated` DOM 重渲染后再按 `data-annot-id` 定位，必要时兜底重试一次）恢复批注卡片显示刚注入的释义，自动查词卡片保持关闭；Esc 优先关闭面板。
- **笔记英文行 E/W 与正文同一条链路**：`NotePanel.doAnnotate()` 在清空选区前把选区矩形作为 `noteAnchor`（`baseX/baseY` + `cardX/cardY`）经 `annotateRange` / `annotateText` 传给 `ArticlePage.annotateAt()`；单词命中时同样设 `protoPickWait`（附带 `notePos`），面板基准点取笔记选区。`protoPick.pending` 期间 `annotationBridge.isProtoPickPending()` 让笔记侧跳过「立即弹卡片」，点选注入后再按 `.note-root [data-annot-id~=id]` 把卡片定位回笔记里的词旁（找不到退到 `notePos`）；取消语义与正文完全一致（点面板外 / ✕ / Esc 删除刚建批注）。
- `showAnnotCardForAnnotation()` 的 `lockCard()` 放在按 `data-annot-id` 找到目标 DOM 之后：找不到直接 return 却不加锁，否则会吞掉随后立即悬停，表现为「要等锁到期后再悬停才有反应」。
- 标注自动填充统一用「本次标注词」专属查词结果：E/W 无论自动查词 T 开关都调 `lookupForAnnotation()`，`createAnnotation(autoFill=true)` 挂 `pendingNoteFill` 由 `annotationLookupResult` 回填并做归一化词校验，不读划词卡片 `wordResult`（残留旧词会串词 / 空内容）。

## 五、人名释义过滤

`server/youdaoParser.js` 的 `isPersonNameDef()` 在主词与原型词解析时统一生效，满足任一即剔除：

- 词性含「【名】」；
- 译文含「（人名）」；
- 音译名强特征：`X语姓氏`（如「英语姓氏」）、`用作男/女/人名`（如「也用作男子名」）、`通常写作 Xxx，首字母大写`；
- 带冒号的人名 / 姓氏标签：`人名：` 或 `姓氏：`（如 `n. （英）人名：Shirk，舍克`）；
- 新版大写 / 无冒号标签与多国别音译：`（Borne，大写）` 括号提示、`人名（姓氏）` / `姓氏（人名）` / `人名（男子名）`，或「人名 / 姓氏 / 大写」与多国别音译 `（德、西、法）博尔内` 同现（如 `n. （Borne，大写）人名（姓氏），（德、西、法）博尔内`）；
- 英文专名括号或单国别音译 + 分号：`（Ardu）人名；（意）阿尔杜`（对应 `arduous` 的原型候选 `ardu`，旧规则只认 `人名：` 冒号与多国别音译，故漏网）、`（英）人名；阿尔杜`、`（Ardu）男子名；（意）阿尔杜`、`人名；（意）阿尔杜`。
- 此外 `parseYoudaoResult()` 对无释义时的 `translation` 段落回退也执行同套人名过滤，`extractYoudaoDefs()` 剥离 `span.trans` 内嵌标签并跳过空译文，防止仅人名释义借回退通道漏进原型词区。

刻意**不单独匹配「姓氏」二字**，也不匹配无冒号的「姓氏」标签（`人名/姓氏 + 分号或逗号 + 音译` 才有音译强特征），避免误删 `surname = "姓，姓氏"` 这类正常释义。过滤后若目标词只剩音标，前端按「仅人名意思」规则隐藏词条。

## 六、测试与验证

- 单测：`npx vitest run server/wordPrototypes.test.js`（18 项）、`server/youdaoParser.test.js`（16 项，含人名过滤与 `（Ardu）人名；（意）阿尔杜` 用例）。
- 语法：`node --check server/wordPrototypes.js`、`node --check server/index.js`。
- 构建：`npm run build`。
- 手动自测（需重启后端）：查 `industries` 确认 `industry` 排在 `industrie` 前；查 `traversing` 确认原型词区无 `travers`；查 `arduous` 确认原型词区无 `ardu`（`n. （Ardu）人名；（意）阿尔杜` 已过滤）；查 `travers` 确认目标词条目隐藏但原型词区保留；右键复制 / 悬停音标发音 / E/W 选择面板。
