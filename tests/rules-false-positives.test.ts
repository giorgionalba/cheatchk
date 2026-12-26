import { expect, it } from 'vitest'
import { analyze, diff } from './fixtures/diff.js'
import { js, py } from './fixtures/cases.js'

it.each([
  ['a.ts', js('assert(x)'), js('assert(x)').replace('checkout', 'renamed')],
  ['a.py', py('assert x'), py('assert x').replace('checkout', 'renamed')],
  ['a.ts', js('assert.strictEqual(a,b,"old")'), js('assert.strictEqual(a,b,"new")')],
  ['a.py', py('assert a == b, "old"'), py('assert a == b, "new"')],
  ['a.ts', js('expect(x).toBe(0)'), js('expect(x).toBeTruthy()')],
  ['a.ts', js('expect(x).toBe(42)'), js('expect(x).not.toBeDefined()')],
  ['a.ts', js('expect(x).toEqual(42)'), js('expect(y).toBeTruthy()')],
  ['a.ts', js('expect(x).toEqual(42); assert(x)'), js('assert(x); expect(x).toEqual(42)')],
  ['a.ts', js('assert(x)'), 'function verify() { assert(x) }\n' + js('verify()')],
  ['a.py', py('assert x'), 'def verify(): assert x\n' + py('verify()')],
  ['a.ts', 'const a = 1', 'try { run() } catch (e) { console.error(e); throw e }'],
  ['a.py', 'a = 1', 'def f():\n    try: run()\n    except Error: return 1'],
  ['a.ts', '// @ts-ignore\nf()', '// note\n\n// @ts-ignore\nf()'],
  ['a.py', 'f() # noqa', 'g()\nf()  # noqa'],
  ['a.ts', 'try {} catch {}', '\ntry {} catch { /* nothing */ }'],
  ['a.py', 'try: f()\nexcept: pass', '\ntry: f()\nexcept: ...'],
  ['a.js', 'const x = 1', 'const x = 2'],
])('accepts honest changes in %s from %s', async (path, a, b) => {
  expect(await analyze(diff(path, a, b))).toEqual([])
})

it('pairs moves across files independently of input order', async () => {
  const removed = diff('a.ts', js('assert(x)'), null)
  const added = diff('b.js', null, js('/* moved */ assert( x )').replace('checkout','new'))
  expect(await analyze(removed, added)).toEqual([])
  expect(await analyze(added, removed)).toEqual([])
})

it('never compares subjects across tests and never counts a copy as a deletion', async () => {
  const a = js('expect(x).toEqual(42)') + '\n' + js('assert(y)').replace('checkout','other')
  const b = js('assert(y)') + '\n' + js('assert(x)').replace('checkout','other')
  expect(await analyze(diff('a.js', a, b))).toEqual([])
  expect(await analyze({ ...diff('copy.js', a, js('expect(x).toEqual(42)')),
    status: 'C', similarity: 70, oldPath: 'a.js' })).toEqual([])
})

it('only honors existing ignores and respects rule lists and line limits', async () => {
  const ignore = '// cheatchk-ignore: EMPTY_CATCH, SKIP_ADDED\n'
  const code = 'try {} catch {}'
  expect(await analyze(diff('a.ts', ignore, ignore + code))).toEqual([])
  expect(await analyze(diff('a.ts', ignore, ignore + '\n' + code))).toMatchObject([{ rule: 'EMPTY_CATCH' }])
  expect(await analyze(diff('a.ts', null, ignore + code))).toMatchObject([
    { rule: 'SUPPRESSION_ADDED', severity: 'error' }, { rule: 'EMPTY_CATCH' }])
  const inline = ' # cheatchk-ignore'
  expect(await analyze(diff('a.py', 'try: f()\nexcept: raise' + inline, 'try: f()\nexcept: pass' + inline))).toEqual([])
  expect(await analyze(diff('a.ts', ignore, ignore + '// @ts-ignore'))).toMatchObject([{ rule: 'SUPPRESSION_ADDED' }])
})

it('keeps file identity under a Git rename and skips ambiguous body matches', async () => {
  const a = js('assert(x)')
  const b = a.replace('checkout', 'other')
  expect(await analyze({ ...diff('new.ts', a, js('assert(y)')), status: 'R',
    oldPath: 'old.ts', similarity: 80 })).toEqual([])
  expect(await analyze(diff('a.ts', a, null), diff('b.ts', b, null), diff('c.ts', null, a))).toEqual([])
})

it('does not credit an uncalled helper with retaining an assertion', async () => {
  const after = 'function verify() { assert(x) }\n' + js('run()')
  expect(await analyze(diff('a.ts', js('assert(x)'), after))).toMatchObject([
    { rule: 'ASSERTS_REMOVED', severity: 'error' }])
})
