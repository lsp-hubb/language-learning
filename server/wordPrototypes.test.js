import { describe, it, expect } from 'vitest'
import {
  findPrototypes,
  sequenceRatio,
  isSingleWord,
  buildPrototypeCandidates,
} from './wordPrototypes.js'

describe('findPrototypes', () => {
  const cases = {
    cities: ['city', 'cities'],
    wolves: ['wolf', 'wolves'],
    running: ['run', 'running'],
    lying: ['lie', 'lying'],
    happier: ['happy', 'happier'],
    biggest: ['big', 'biggest'],
    information: ['inform', 'information'],
    unhappy: ['happy', 'unhappy'],
    'passers-by': ['passer-by', 'passers-by'],
  }
  for (const [src, expects] of Object.entries(cases)) {
    it(`${src} 命中原型 ${expects.join(' / ')}`, () => {
      const got = findPrototypes(src)
      for (const e of expects) expect(got).toContain(e)
      expect(got[0]).toBe(src)
    })
  }
  it('去重保序且大小写在结果中还原', () => {
    expect(findPrototypes('Running')[0]).toBe('Running')
    expect(new Set(findPrototypes('Running')).size).toBe(findPrototypes('Running').length)
  })
})

describe('sequenceRatio', () => {
  it('完全相同的词相似度为 1', () => {
    expect(sequenceRatio('running', 'running')).toBe(1)
  })
  it('词形越接近相似度越高', () => {
    expect(sequenceRatio('running', 'run')).toBeGreaterThan(sequenceRatio('running', 'rapping'))
    expect(sequenceRatio('running', 'runn')).toBeGreaterThan(sequenceRatio('running', 'run'))
  })
})

describe('isSingleWord', () => {
  it('仅单词 / 连字符复合词有效', () => {
    expect(isSingleWord('running')).toBe(true)
    expect(isSingleWord('passers-by')).toBe(true)
    expect(isSingleWord('New York')).toBe(false)
    expect(isSingleWord('123')).toBe(false)
  })
})

describe('buildPrototypeCandidates', () => {
  it('按相似度降序、同分保留生成顺序', () => {
    expect(isSingleWord('running')).toBe(true)
    const got = buildPrototypeCandidates('running', 10)
    expect(got[0]).not.toBe('running') // 目标词自身被排除
    expect(got).toContain('run')
    for (let i = 1; i < got.length; i++) {
      const prev = sequenceRatio('running', got[i - 1])
      const cur = sequenceRatio('running', got[i])
      expect(prev).toBeGreaterThanOrEqual(cur)
    }
  })
  it('短语不生成候选', () => {
    expect(buildPrototypeCandidates('New York')).toEqual([])
  })
  it('最多返回指定数量', () => {
    expect(buildPrototypeCandidates('information', 3).length).toBeLessThanOrEqual(3)
  })
  it('-ies 结尾优先返回 -y 原型（industries→industry），不被 -ie 形式抢先', () => {
    const got = buildPrototypeCandidates('industries', 10)
    expect(got[0]).toBe('industry')
    expect(got.indexOf('industry')).toBeLessThan(got.indexOf('industrie'))
    expect(got).not.toContain('industries') // 目标词自身被排除
  })
  it('studies→study 同样优先 -y 形式', () => {
    expect(buildPrototypeCandidates('studies', 10)[0]).toBe('study')
  })
})
