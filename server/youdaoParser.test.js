import { describe, it, expect } from 'vitest'
import {
  decodeHtmlEntities,
  extractYoudaoPhonetic,
  extractYoudaoDefs,
  extractYoudaoTranslation,
  parseYoudaoResult,
} from './youdaoParser.js'

describe('decodeHtmlEntities', () => {
  it('解码 HTML 实体（&lt; / &gt; / &amp; / 数字实体）', () => {
    expect(decodeHtmlEntities('&lt;非正式&gt;')).toBe('<非正式>')
    expect(decodeHtmlEntities('&lt;美&gt; &amp; &quot;x&quot;')).toBe('<美> & "x"')
    expect(decodeHtmlEntities('&#60;tag&#62; &#x3C;')).toBe('<tag> <')
  })
  it('未知实体原样保留', () => {
    expect(decodeHtmlEntities('&notanentity;')).toBe('&notanentity;')
  })
})

describe('extractYoudaoPhonetic', () => {
  it('剥掉斜杠内侧空格 "/ həˈləʊ /" → "/həˈləʊ/"', () => {
    const html = `<div class="phone_con">
      <div class="per-phone"><span>英</span><span class="phonetic">/ həˈləʊ /</span></div>
      <div class="per-phone"><span>美</span><span class="phonetic">/ ˈloʊ /</span></div>
    </div>`
    expect(extractYoudaoPhonetic(html)).toEqual({ uk: '/həˈləʊ/', us: '/ˈloʊ/' })
  })
  it('备选方案同样去掉内侧空格', () => {
    const html = `<span class="phonetic">/ həˈləʊ /</span><span class="phonetic">/ həˈloʊ /</span>`
    expect(extractYoudaoPhonetic(html)).toEqual({ uk: '/həˈləʊ/', us: '/həˈloʊ/' })
  })
})

describe('extractYoudaoDefs', () => {
  it('解码释义与词性中的实体', () => {
    const html = `<li class="word-exp"><span class="pos">&lt;非正式&gt;</span><span class="trans">&lt;口&gt; 你好</span></li>`
    expect(extractYoudaoDefs(html)).toEqual([
      { part_of_speech: '<非正式>', translation: '<口> 你好' },
    ])
  })
  it('过滤人名条目：词性【名】或译文含（人名）满足任一即剔除', () => {
    const html = `
      <li class="word-exp"><span class="pos">n.</span><span class="trans">枯燥的，无聊的</span></li>
      <li class="word-exp"><span class="pos">【名】</span><span class="trans">（Dull）（罗、匈）杜尔，（柬）杜，（英）达尔（人名）</span></li>
      <li class="word-exp"><span class="pos">【名】</span><span class="trans">普通名词不应误删</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">姓氏来源（人名）</span></li>`
    expect(extractYoudaoDefs(html)).toEqual([
      { part_of_speech: 'n.', translation: '枯燥的，无聊的' },
    ])
  })
  it('全部为人名条目时返回空释义列表', () => {
    const html = `<li class="word-exp"><span class="pos">【名】</span><span class="trans">（Foster）福斯特（人名）</span></li>`
    expect(extractYoudaoDefs(html)).toEqual([])
  })
  it('过滤音译人名 / 姓氏译名（n. 词性但含 X语姓氏 / 也用作男子名 / 通常写作 Xxx，首字母大写）', () => {
    const html = `
      <li class="word-exp"><span class="pos">n.</span><span class="trans">穿过；横穿</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">特拉弗斯（英语姓氏，也用作男子名；通常写作 Travers，首字母大写）</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">史密斯（英语姓氏）</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">创造，创新</span></li>`
    expect(extractYoudaoDefs(html)).toEqual([
      { part_of_speech: 'n.', translation: '穿过；横穿' },
      { part_of_speech: 'n.', translation: '创造，创新' },
    ])
  })
  it('过滤「（英）人名：Xxx，音译」格式（保留同一词条下的正常释义）', () => {
    const html = `
      <li class="word-exp"><span class="pos">v.</span><span class="trans">逃避，推卸，回避（责任、义务等）</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">（英）人名：Shirk，舍克</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">（英）姓氏：Shirk，舍克</span></li>`
    expect(extractYoudaoDefs(html)).toEqual([
      { part_of_speech: 'v.', translation: '逃避，推卸，回避（责任、义务等）' },
    ])
  })
  it('过滤「（Borne，大写）人名（姓氏），（德、西、法）博尔内」格式（保留同一词条下的正常释义）', () => {
    const html = `
      <li class="word-exp"><span class="pos">v.</span><span class="trans">bear 的过去分词：忍受，承受；生子女；（用于 be borne in on/upon somebody）使某人逐渐认识到</span></li>
      <li class="word-exp"><span class="pos">adj.</span><span class="trans">（构成复合形容词）由……传播、携带或运送的</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">（Borne，大写）人名（姓氏），（德、西、法）博尔内</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">(Borne, 大写) 人名（姓氏）</span></li>`
    expect(extractYoudaoDefs(html)).toEqual([
      { part_of_speech: 'v.', translation: 'bear 的过去分词：忍受，承受；生子女；（用于 be borne in on/upon somebody）使某人逐渐认识到' },
      { part_of_speech: 'adj.', translation: '（构成复合形容词）由……传播、携带或运送的' },
    ])
  })
  it('过滤「（Ardu）人名；（意）阿尔杜」格式（英文专名括号 + 分号 + 单国别音译）', () => {
    const html = `
      <li class="word-exp"><span class="pos">adj.</span><span class="trans">艰辛的，困难的</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">（Ardu）人名；（意）阿尔杜</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">（英）人名；阿尔杜</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">（Ardu）男子名；（意）阿尔杜</span></li>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">人名（男子名），（英）阿尔杜</span></li>`
    expect(extractYoudaoDefs(html)).toEqual([
      { part_of_speech: 'adj.', translation: '艰辛的，困难的' },
    ])
  })
  it('不误删 surname="姓氏" 这类正常释义（仅「姓氏」二字不含音译强特征）', () => {
    const html = `<li class="word-exp"><span class="pos">n.</span><span class="trans">姓，姓氏</span></li>`
    expect(extractYoudaoDefs(html)).toEqual([
      { part_of_speech: 'n.', translation: '姓，姓氏' },
    ])
  })
})

describe('extractYoudaoTranslation', () => {
  it('去标签并解码实体', () => {
    const html = `<p class="trans-content">&lt;书&gt;<b>你好</b> &lt;/书&gt;</p>`
    expect(extractYoudaoTranslation(html)).toBe('<书>你好 </书>')
  })
})

describe('parseYoudaoResult', () => {
  it('有释义时不产出 translation', () => {
    const html = `<div class="phone_con"><div class="per-phone"><span>英</span><span class="phonetic">/həˈləʊ/</span></div></div>
      <li class="word-exp"><span class="pos">n.</span><span class="trans">你好</span></li>
      <p class="trans-content">段落翻译</p>`
    const r = parseYoudaoResult(html)
    expect(r.phonetic_uk).toBe('/həˈləʊ/')
    expect(r.definitions).toEqual([{ part_of_speech: 'n.', translation: '你好' }])
    expect(r.translation).toBe('')
  })
  it('无释义时回退段落翻译', () => {
    const r = parseYoudaoResult('<p class="trans-content">段落翻译</p>')
    expect(r.definitions).toEqual([])
    expect(r.translation).toBe('段落翻译')
  })
  it('回退段落翻译本身是人名释义时也不漏进结果', () => {
    const r = parseYoudaoResult('<p class="trans-content">（Ardu）人名；（意）阿尔杜</p>')
    expect(r.definitions).toEqual([])
    expect(r.translation).toBe('')
  })
})
