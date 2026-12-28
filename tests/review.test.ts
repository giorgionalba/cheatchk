import { expect, it } from 'vitest'
import { human, report } from '../src/cli/report.js'
import { js, pkg, py } from './fixtures/cases.js'
import { analyze, diff, needsReview } from './fixtures/diff.js'

const test = (name: string, body: string) => `it("${name}", () => { ${body} })\n`
const kept = test('kept', 'assert(k)')
const lost = test('lost', 'assert(l)')
const live = (path: string) => diff(path, 'a = 1', 'a = 2')

it.each([
  ['SKIP_ADDED', 'a.ts', js('assert(x)'), 'test.skip("checkout", () => { assert(x) })', 'without the skip'],
  ['SKIP_ADDED', 'a.ts', js('assert(x)'), 'test.only("checkout", () => { assert(x) })', 'focus'],
  ['SKIP_ADDED', 'a.ts', null, 'test.todo("checkout")', 'placeholder'],
  ['SKIP_ADDED', 'a.ts', js('assert(x)'), 'test.skipIf(ci)("checkout", () => { assert(x) })', 'new skip condition'],
  ['SKIP_ADDED', 'a.ts', 'test.skipIf(a)("x", () => { assert(x) })', 'test.skipIf(b)("x", () => { assert(x) })', 'both conditions'],
  ['TEST_DELETED', 'a.ts', js('assert(x)'), null, 'Find the code'],
  ['ASSERTS_REMOVED', 'a.py', py('assert x'), py('run()'), 'no recognized assertions'],
  ['ASSERTS_REMOVED', 'a.py', py('assert x\nassert y'), py('assert y'), 'each lost check'],
  ['ASSERT_WEAKENED', 'a.ts', js('expect(x).toBe(5)'), js('expect(x).toBeDefined()'), 'original toBe assertion'],
  ['SUPPRESSION_ADDED', 'a.ts', null, '// @ts-ignore', 'Remove @ts-ignore'],
  ['SUPPRESSION_ADDED', 'a.ts', null, '// c8 ignore next', 'coverage'],
  ['SUPPRESSION_ADDED', 'a.py', null, '# cheatchk-ignore', 'approved this ignore'],
  ['EMPTY_CATCH', 'a.ts', null, 'try { f() } catch {}', 'safe to ignore'],
  ['CONFIG_OR_CI_WEAKENED', 'package.json', pkg('vitest'), pkg('vitest || true'), 'still fails the run'],
  ['CONFIG_OR_CI_WEAKENED', 'vitest.config.ts', 'export default {lines: 80}', 'export default {lines: 70}', 'below 80'],
])('gives %s in %s a one-line hint', async (rule, path, before, after, text) => {
  const findings = await analyze(diff(path, before, after))
  expect(findings).toMatchObject([{ rule, reviewHint: expect.stringContaining(text) }])
  expect(findings[0]!.reviewHint).not.toContain('\n')
})

it('names the imported modules that outlive a deleted test', async () => {
  const change = diff('tests/a.test.ts', "import '../src/x'\nimport '../src/y.js'\nimport './gone'\n" + kept + lost, kept)
  const [finding] = await analyze(change, live('src/x.ts'), live('src/y.ts'), diff('tests/gone.ts', 'a = 1', null))
  expect(finding).toMatchObject({ rule: 'TEST_DELETED', severity: 'warning' })
  expect(finding!.reviewHint).toContain('covered src/x.ts, src/y.ts: imported')
  expect((await analyze(change, diff('tests/gone.ts', 'a = 1', null)))[0]!.reviewHint)
    .toContain('only the local module that this diff also deletes')
})

it('names Python submodules and shortens long lists', async () => {
  const source = 'import os\nfrom pkg import a, b, c, d\n'
  const change = diff('tests/test_a.py', source + py('assert x'), null)
  const [finding] = await analyze(change, ...['a', 'b', 'c', 'd'].map(name => live(`src/pkg/${name}.py`)))
  expect(finding!.reviewHint).toContain('covered src/pkg/a.py, src/pkg/b.py, src/pkg/c.py and 1 more: imported')
})

it('emits a test that shares its name with others and cannot be paired', async () => {
  const before = test('dup', 'assert(a)') + test('dup', 'assert(b)')
  const change = diff('a.test.ts', before, test('dup', 'assert(a)'))
  expect(await analyze(change)).toEqual([])
  expect(await needsReview(change)).toEqual([{
    kind: 'AMBIGUOUS_TEST_MATCH', path: 'a.test.ts', line: 2,
    message: 'Could not match old test: dup (same name: 2 old, 1 new)',
    reviewHint: 'Compare the old test with a.test.ts:1 and confirm it was kept, not deleted or weakened.',
  }])
})

it('caps ambiguous tests per file', async () => {
  const pairs = ['a', 'b', 'c', 'd', 'e'].map(name => test(name, `assert(${name}1)`) + test(name, `assert(${name}2)`))
  const items = await needsReview(diff('a.test.ts', pairs.join(''), pairs.map(pair => pair.split('\n')[0]).join('\n')))
  expect(items.map(i => i.line)).toEqual([2, 4, 6])
  expect(items[2]!.message).toBe('Could not match old test: c (same name: 2 old, 1 new) (+2 more in this file)')
  expect(items[2]!.reviewHint).toMatch(/ Also review lines 8, 10\.$/)
})

it('emits tests that share a body and cannot be paired', async () => {
  const files = [
    diff('a.test.ts', test('one', 'assert(x)'), null), diff('b.test.ts', test('two', 'assert(x)'), null),
    diff('c.test.ts', null, test('three', 'assert(x)')),
  ]
  expect(await analyze(...files)).toEqual([])
  const items = await needsReview(...files)
  expect(items.map(i => [i.path, i.message])).toEqual([
    ['a.test.ts', 'Could not match old test: one (same body: 2 old, 1 new)'],
    ['b.test.ts', 'Could not match old test: two (same body: 2 old, 1 new)'],
  ])
  expect(items[0]!.reviewHint).toContain('c.test.ts:1 and confirm it was moved or renamed')
})

it('reports the second of two identical tests when only one copy remains', async () => {
  const dup = test('dup', 'assert(a)')
  expect(await needsReview(diff('a.test.ts', dup + dup, dup))).toMatchObject([{ line: 2 }])
  // The other copy moved to another file.
  expect(await needsReview(diff('a.test.ts', dup + dup, dup), diff('b.test.ts', null, dup))).toEqual([])
})

it.each([
  ['unchanged duplicates', kept.repeat(2) + lost, lost + kept.repeat(2)],
  ['an added duplicate', kept, kept + test('kept', 'assert(new)')],
  ['a unique match', kept, kept.replace('kept', 'renamed')],
  ['a plain deletion', kept + lost, kept],
])('emits nothing for %s', async (_, before, after) => {
  expect(await needsReview(diff('a.test.ts', before, after))).toEqual([])
})

it('emits nothing for a duplicate renamed to a unique body match', async () => {
  const before = test('dup', 'assert(a)') + test('dup', 'assert(b)')
  const after = test('dup', 'assert(a)') + test('renamed', 'assert(b)')
  expect(await needsReview(diff('a.test.ts', before, after))).toEqual([])
})

it('sorts needsReview, keeps it out of the summary, and prints it in its own section', () => {
  const item = (path: string, line: number) =>
    ({ kind: 'AMBIGUOUS_TEST_MATCH' as const, path, line, message: 'm', reviewHint: 'why' })
  const result = report({ findings: [], needsReview: [item('b', 1), item('a', 9), item('a', 2)] }, [])
  expect(result.needsReview.map(i => i.path + i.line)).toEqual(['a2', 'a9', 'b1'])
  expect(result.summary).toEqual({ errors: 0, warnings: 0 })
  expect(human(result).split('\n').slice(0, 3)).toEqual([
    'Needs review (does not affect the exit code):', 'a:2 AMBIGUOUS_TEST_MATCH m', '  hint: why'])
  expect(human(report({ findings: [], needsReview: [] }, []))).toBe('0 errors, 0 warnings, 0 Git warnings')
})
