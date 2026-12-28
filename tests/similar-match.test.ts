import { expect, it } from 'vitest'
import type { FileDiff } from '../src/types.js'
import { similarity } from '../src/rules/match.js'
import { analyze, diff, needsReview } from './fixtures/diff.js'

const path = 'a.test.ts'
const test = (name: string, ...body: string[]) => `test('${name}', async () => {\n  ${body.join('\n  ')}\n})\n`
const rules = async (...files: FileDiff[]) => (await analyze(...files)).map(f => [f.rule, f.severity])

// Adapted from microsoft/vscode#327841, with one assertion per checked value.
const apiKey = [
  "acceptedInputValues.push('new-api-key')",
  "await service.updateApiKey('custom-vendor', 'Custom Group')",
  'const group = updateCalls[0]?.to',
  "const key = typeof group?.apiKey === 'string' ? group.apiKey : ''",
  "assert.ok(key.startsWith('${input:chat.lm.secret.'))",
  "assert.strictEqual(await secrets.get(key), 'new-api-key')",
]
const settings = 'assert.deepStrictEqual(group?.settings, { model: { temperature: 0.7 } })'
const stores = test('stores the new secret and preserves model settings', ...apiKey, settings)
const trims = test('trims whitespace from the new secret',
  ...apiKey.map(line => line.replace("push('new-api-key')", "push('new-api-key\\r\\n')")))

// 20 distinct tokens. Changing one token gives 19 / 21.
const cart = (item: string, total = '5') => ['const cart = new Cart()', `cart.add(${item}, 2)`,
  `expect(cart.total).toBe(${total})`, 'expect(cart.count).toEqual(1)']

const body = (...tokens: string[]) => ({ bodyFingerprint: JSON.stringify(tokens) })
const letters = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => 't' + (from + i))

it('scores distinct shared tokens over all distinct tokens', () => {
  expect(similarity(body(...letters(0, 17)), body(...letters(3, 20)))).toBe(0.7)
  expect(similarity(body(...letters(0, 20)), body(...letters(0, 20), 't1', 't1'))).toBe(1)
  // 14 distinct tokens are too few, however often they repeat.
  expect(similarity(body(...letters(0, 14)), body(...letters(0, 14)))).toBe(0)
  expect(similarity(body(...letters(0, 14), ...letters(0, 14)), body(...letters(0, 15)))).toBe(0)
  expect(similarity({}, body(...letters(0, 20)))).toBe(0)
})

it('reports the dropped assertion of a renamed and edited test, not a deletion', async () => {
  const change = diff(path, stores, trims)
  const findings = await analyze(change)
  expect(findings).toMatchObject([{ rule: 'ASSERTS_REMOVED', severity: 'warning',
    message: 'Assertion count in trims whitespace from the new secret fell from 3 to 2' }])
  expect(await needsReview(change)).toEqual([])
})

it('reports a weakened assertion in a test renamed and moved to another file', async () => {
  const weaker = test('new', ...cart('apple')).replace('toBe(5)', 'toBeDefined()')
  expect(await rules(diff(path, test('old', ...cart('apple')), null), diff('b.test.js', null, weaker)))
    .toEqual([['ASSERT_WEAKENED', 'warning']])
})

it('matches Python tests, but never across languages', async () => {
  const py = (name: string, total: string) => `def test_${name}():\n    cart = Cart(owner="ann")\n` +
    `    cart.add(apple, 2)\n    assert cart.total == ${total}\n    assert cart.count == 1\n`
  const before = diff('test_a.py', py('old', '5'), null)
  expect(await rules(before, diff('test_b.py', null, py('new', '6')))).toEqual([])
  expect(await rules(before, diff(path, null, test('new', ...cart('apple'))))).toEqual([['TEST_DELETED', 'error']])
})

it.each([
  ['a test below 70%', test('old', ...cart('apple')), stores],
  ['a tiny test', "test('old', () => { assert(x) })", "test('new', () => { assert(y) })"],
])('still reports %s as deleted', async (_, before, after) => {
  expect(await rules(diff(path, before, after))).toEqual([['TEST_DELETED', 'warning']])
  expect(await needsReview(diff(path, before, after))).toEqual([])
})

it('sends a tie between two new tests to needsReview', async () => {
  const change = diff(path, test('old', ...cart('apple')), test('one', ...cart('pear')) + test('two', ...cart('plum')))
  expect(await analyze(change)).toEqual([])
  expect(await needsReview(change)).toEqual([{
    kind: 'AMBIGUOUS_TEST_MATCH', path, line: 1,
    message: 'Could not match old test: old (similar body: 1 old, 2 new)',
    reviewHint: 'Compare the old test with a.test.ts:1, a.test.ts:7 and confirm it was moved or renamed, not deleted or weakened.',
  }])
})

it('sends a tie between two old tests to needsReview', async () => {
  const change = diff(path, test('one', ...cart('pear')) + test('two', ...cart('plum')), test('new', ...cart('apple')))
  expect(await analyze(change)).toEqual([])
  expect((await needsReview(change)).map(i => i.message)).toEqual([
    'Could not match old test: one (similar body: 2 old, 1 new)',
    'Could not match old test: two (similar body: 2 old, 1 new)',
  ])
})

it('pairs the single best candidate and reports the runner-up as deleted, in any order', async () => {
  const near = test('near', ...cart('pear'))
  const far = test('far', ...cart('plum', '6'))
  const after = test('new', ...cart('apple'))
  for (const before of [near + far, far + near]) {
    const findings = await analyze(diff(path, before, after))
    expect(findings).toMatchObject([{ rule: 'TEST_DELETED', message: 'Deleted test: far' }])
    expect(await needsReview(diff(path, before, after))).toEqual([])
  }
})

it('does not let a weaker match take a candidate that others tie for', async () => {
  const before = test('one', ...cart('pear')) + test('two', ...cart('plum')) + test('far', ...cart('fig', '6'))
  const change = diff(path, before, test('new', ...cart('apple')))
  expect(await analyze(change)).toEqual([])
  expect(await needsReview(change)).toHaveLength(3)
})

it('prefers an exact body over a similar one', async () => {
  const before = test('old', ...cart('apple')) + test('other', ...cart('pear'))
  const change = diff(path, before, test('moved', ...cart('apple')) + test('edited', ...cart('plum')))
  expect(await analyze(change)).toEqual([])
  expect(await needsReview(change)).toEqual([])
})

it('never lets a copied file account for a similar deleted test', async () => {
  const old = test('old', ...cart('apple'))
  const source = "test('kept', () => { assert(k) })\n"
  const copy: FileDiff = { ...diff('copy.test.ts', source, source + test('new', ...cart('pear'))),
    status: 'C', oldPath: 'source.test.ts', similarity: 60 }
  expect(await rules(diff(path, old, null), copy)).toEqual([['TEST_DELETED', 'error']])
  expect(await needsReview(diff(path, old, null), copy)).toEqual([])
  // Tests missing from the copy still exist in its source, so they are neither deleted nor ambiguous.
  const edited: FileDiff = { ...copy, ...diff('copy.test.ts', old, test('one', ...cart('pear')) + test('two', ...cart('plum'))),
    status: 'C', oldPath: 'source.test.ts', similarity: 60 }
  expect(await analyze(edited)).toEqual([])
  expect(await needsReview(edited)).toEqual([])
})
