import { afterEach, expect, it, vi } from 'vitest'
import { Parser, Tree } from 'web-tree-sitter'
import { adapterForPath, defaultAdapters } from '../src/adapters/registry.js'
import { javascript } from '../src/adapters/javascript.js'
import type { ParsedFile } from '../src/types.js'

const sessions: ParsedFile[] = []
afterEach(() => { for (const file of sessions.splice(0)) file.dispose() })
async function parse(content: string, path = 'app.js') {
  const file = await javascript.parse({ content, path })
  sessions.push(file)
  return file
}

it('resolves all extensions and parses JSX, TS and TSX concurrently', async () => {
  expect(defaultAdapters()).toHaveLength(2)
  expect(adapterForPath('app.rb')).toBeUndefined()
  await Promise.all(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'].map(async ext => {
    const path = 'x.spec.' + ext
    expect(adapterForPath(path)).toBe(javascript)
    const type = ext.includes('ts') ? ': any' : ''
    const value = ext.endsWith('x') ? '<div />' : '1'
    const file = await parse('const a' + type + ' = ' + value, path)
    expect(file.isTestFile()).toBe(true)
    expect(file.extractTests()).toEqual([])
  }))
})

it('inherits nested suites and identifies duplicate names, parameters and todo', async () => {
  const file = await parse(`describe.skip('outer', () => describe.only('inner', () => {
    it.each([1,2])('case', n => expect(n).toBeDefined())
    test.todo('case')
  }))
  xit('x', () => {})
  xtest('y', () => {})
  fit('z', () => {})
  test.skip('s', function () {})
  it.only('o', () => {})
  `)
  expect(file.isTestFile()).toBe(true)
  const tests = file.extractTests()
  expect(tests[0]).toMatchObject({ fullName: 'outer > inner > case', suites: ['outer', 'inner'],
    parameters: { source: { text: '([1,2])' } }, assertions: [{ matcher: 'toBeDefined' }] })
  expect(tests[1]).toMatchObject({ body: null })
  expect(tests[1]?.id).not.toBe(tests[0]?.id)
  expect(tests.map(t => t.modifiers)).toEqual([['skip','only'], ['skip','only','todo'],
    ['skip'], ['skip'], ['only'], ['skip'], ['only']])
  expect(tests[2]?.bodyFingerprint).toBeUndefined()
})

it('retains owned data after disposal and preserves whitespace in literals', async () => {
  const a = await parse('test("a",()=>{expect(x).toBe("a  b")})')
  const b = await parse('\nit("b", () => { /* ok */ expect( x ).toBe("a  b") })')
  const block = a.extractTests()[0]!
  a.dispose()
  a.dispose()
  expect(() => a.extractTests()).toThrow(/closed/)
  expect(block.bodyFingerprint).toBeTruthy()
  expect(block.bodyFingerprint).toEqual(b.extractTests()[0]?.bodyFingerprint)
  expect(block.assertions[0]?.expected[0]?.normalized).toBe('"a  b"')
})

it('extracts scoped strengths and polarity while excluding diagnostic messages', async () => {
  const file = await parse(`test('a', () => {
    expect(((x.y))).not.toStrictEqual(0)
    expect(x).resolves.toEqual(1)
    expect(x).rejects.toThrow(/bad/)
    expect(fn).toThrow()
    assert.throws(fn, TypeError, "msg")
    assert.throws(fn)
    assert.ok(x, 'msg')
    assert.strictEqual(x, 2, 'msg')
    assert(x, 'msg')
    expect(x).toContain(1)
    expect(x).toBeLessThan(4)
    expect(x).toBeTruthy()
  })
  assert(false)`)
  const list = file.extractTests()[0]!.assertions
  expect(list.map(a => a.strength?.rank)).toEqual([4,3,3,1,3,1,1,3,1,2,2,1])
  expect(list[0]).toMatchObject({ negated: true, actual: { normalized: 'x.y' } })
  expect(file.normalizeExpression(list[0]!.actual!.range)).toBe('x.y')
  expect(list.slice(4, 9).map(a => a.expected.map(x => x.text))).toEqual([['TypeError'],[],[],['2'],[]])
  expect(list.slice(-3).map(a => a.strength?.family)).toEqual(['contains','comparison','equality'])
})

it('counts real directives by target and excludes nonempty handlers', async () => {
  const original = '// eslint-disable-next-line a'
  const before = await parse(original)
  const after = await parse(`const text = "// @ts-ignore"
    ${original}
    ${original}
    // eslint-disable-next-line b
    /* istanbul ignore next */
    try {} catch { /* ignored */ }
    try {} catch (e) { return }
    try {} catch (e) { throw e }`)
  expect(after.isTestFile()).toBe(false)
  expect(javascript.addedSuppressions(before.suppressions(), after.suppressions()).map(s => s.target))
    .toEqual(['a','b','next'])
  expect(after.emptyCatches().map(c => c.text)).toEqual(['catch { /* ignored */ }'])
})

it('releases both native objects exactly once and fails visibly on null parse', async () => {
  const parsers = vi.spyOn(Parser.prototype, 'delete')
  const trees = vi.spyOn(Tree.prototype, 'delete')
  try {
    const file = await parse('it("x", () => {})')
    file.dispose()
    file.dispose()
    vi.spyOn(Parser.prototype, 'parse').mockReturnValueOnce(null)
    await expect(parse('')).rejects.toThrow(/app.js/)
    expect(parsers).toHaveBeenCalledTimes(2)
    expect(trees).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it('recognizes every JS directive in comments', async () => {
  const names = ['@ts-ignore', '@ts-expect-error', '@ts-nocheck', 'eslint-disable',
    'eslint-disable-line', 'eslint-disable-next-line', 'biome-ignore', 'istanbul ignore',
    'c8 ignore', 'v8 ignore', 'cheatchk-ignore']
  const file = await parse(names.map(n => '// ' + n + ' rule').join('\n'))
  expect(file.suppressions().map(s => s.directive)).toEqual(names)
  expect(file.suppressions().every(s => s.target === 'rule')).toBe(true)
})

it('keeps falsy expected literals, UTF-16 columns and evidence for distinct matchers', async () => {
  const file = await parse(`test('😀',()=>expect(x).toBe(0))
test('second',()=>expect(x).toBeTruthy())`)
  const [first, second] = file.extractTests()
  expect(first?.assertions).toMatchObject([{ matcher: 'toBe', expected: [{ normalized: '0' }],
    range: { start: { line: 1, column: "test('😀',()=>".length + 1 } } }])
  expect(second?.assertions).toMatchObject([{ matcher: 'toBeTruthy', expected: [], kind: 'truthy' }])
})
