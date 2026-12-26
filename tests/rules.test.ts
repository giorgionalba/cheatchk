import { expect, it, vi } from 'vitest'
import { analyze, diff } from './fixtures/diff.js'
import { js, py } from './fixtures/cases.js'
import { defaultAdapters } from '../src/adapters/registry.js'
import { runRules } from '../src/rules/index.js'

it.each([
  ['a.ts', js('assert(x)'), 'test.skip("checkout", () => { assert(x) })'],
  ['a.js', null, 'it.todo("later")'],
  ['a.js', "describe('s',()=>{it('a',()=>{})})", "describe.skip('s',()=>{it('a',()=>{})})"],
  ['a.py', py('assert x'), '@pytest.mark.skip\n' + py('assert x')],
  ['a.py', null, '@unittest.skip("later")\n' + py('pass')],
  ['a.py', py('assert x'), py('pytest.skip("later")\nassert x')],
] as const)('reports newly inactive tests in %s', async (path, a, b) => {
  expect(await analyze(diff(path, a, b))).toMatchObject([{ rule: 'SKIP_ADDED', severity: 'error', path }])
})

it.each([
  ['a.ts', js('assert(x); assert(y)'), js('assert(y)'), js('run()')],
  ['a.py', py('assert x\nassert y'), py('assert y'), py('run()')],
])('distinguishes removal, reduction and deletion in %s', async (path, a, partial, empty) => {
  expect(await analyze(diff(path, a, null))).toMatchObject([
    { rule: 'TEST_DELETED', severity: 'error', before: { text: a, path } }])
  expect(await analyze(diff(path, a, partial))).toMatchObject([{ rule: 'ASSERTS_REMOVED', severity: 'warning' }])
  expect(await analyze(diff(path, a, empty))).toMatchObject([{ rule: 'ASSERTS_REMOVED', severity: 'error' }])
})

it.each([
  ['a.ts', js('expect((x)).toEqual(42)'), js('expect(x).toBeDefined()')],
  ['a.js', js('assert.strictEqual(x, 42)'), js('assert.ok(x)')],
  ['a.js', js('expect(fn).toThrow(TypeError)'), js('expect(fn).toThrow()')],
  ['a.py', py('assert x == 42'), py('assert x')],
  ['a.py', py('with pytest.raises(ValueError): run()'), py('with pytest.raises(Exception): run()')],
])('recognizes structural weakening in %s', async (path, a, b) => {
  expect(await analyze(diff(path, a, b))).toMatchObject([
    { rule: 'ASSERT_WEAKENED', severity: 'warning', before: { path }, after: { path } }])
  expect(await analyze(diff(path, b, a))).toEqual([])
})

it.each([
  ['a.ts', '// @ts-ignore'], ['a.js', '// eslint-disable'], ['a.py', '# type: ignore'],
  ['a.py', '# noqa'], ['a.py', '# cheatchk-ignore'], ['a.ts', '// cheatchk-ignore: SUPPRESSION_ADDED'],
])('reports a new directive in %s', async (path, comment) => {
  expect(await analyze(diff(path, null, comment))).toMatchObject([
    { rule: 'SUPPRESSION_ADDED', severity: 'error', line: 1, after: { text: comment } }])
})

it.each([
  ['a.ts', 'try { f() } catch(e) { log(e) }', 'try { f() } catch(e) { /* silent */ }'],
  ['a.py', 'try: f()\nexcept Error: raise', 'try: f()\nexcept Error: pass'],
])('counts new empty handlers in %s', async (path, a, b) => {
  for (const before of [null, a, b]) {
    const after = before === b ? b + '\n' + b : b
    expect(await analyze(diff(path, before, after))).toMatchObject([{ rule: 'EMPTY_CATCH', severity: 'warning' }])
  }
})

it('disposes the parsed snapshot even when extraction fails', async () => {
  const adapter = defaultAdapters()[0]!
  const parsed = await adapter.parse({ path: 'x.ts', content: '' })
  const dispose = vi.spyOn(parsed, 'dispose')
  await expect(runRules([diff('x.ts', null, '')], [{ ...adapter, parse: async () => ({
    ...parsed, suppressions() { throw new Error('fixture') },
  }) }])).rejects.toThrow('fixture')
  expect(dispose).toHaveBeenCalledOnce()
})
