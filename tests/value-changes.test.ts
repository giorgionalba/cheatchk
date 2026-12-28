import { expect, it } from 'vitest'
import type { FileDiff } from '../src/types.js'
import { js, py } from './fixtures/cases.js'
import { analyze, diff, needsReview } from './fixtures/diff.js'

const review = async (path: string, before: string, after: string) => {
  const source = path.endsWith('.py') ? py : js
  const change = diff(path, source(before), source(after))
  expect(await analyze(change)).toEqual([])
  return needsReview(change)
}
const kinds = async (path: string, before: string, after: string) =>
  (await review(path, before, after)).map(item => item.kind)

it.each([
  ['a.ts', 'expect(x).toBeCloseTo(0.3, 5)', 'expect(x).toBeCloseTo(0.3, 1)', 'numDigits from 5 to 1'],
  ['a.ts', 'expect(x).toBeCloseTo(0.3)', 'expect(x).toBeCloseTo(0.3, 0)', 'numDigits from 2 to 0'],
  ['a.ts', 'expect(x).toEqual({ a: expect.closeTo(1, 5) })', 'expect(x).toEqual({ a: expect.closeTo(1, 1) })', 'numDigits from 5 to 1'],
  ['a.ts', 'assert.closeTo(x, 5, 0.1)', 'assert.closeTo(x, 5, 2)', 'delta from 0.1 to 2'],
  ['a.ts', 'expect(x).to.be.closeTo(5, 0.1)', 'expect(x).to.be.closeTo(5, 2)', 'delta from 0.1 to 2'],
  ['a.py', 'assert x == pytest.approx(5, rel=1e-6)', 'assert x == pytest.approx(5, rel=0.1)', 'rel from 1e-6 to 0.1'],
  ['a.py', 'assert x == approx(5)', 'assert x == approx(5, abs=1)', 'abs from default to 1'],
  ['a.py', 'assert x == approx(5, 0.01)', 'assert x == approx(5, 0.5)', 'rel from 0.01 to 0.5'],
  ['a.py', 'assert math.isclose(x, 5, rel_tol=1e-9)', 'assert math.isclose(x, 5, rel_tol=1e-2)', 'rel_tol from 1e-9 to 1e-2'],
  ['a.py', 'assert np.allclose(x, y, atol=1e-8)', 'assert np.allclose(x, y, atol=1e-3)', 'atol from 1e-8 to 1e-3'],
  ['a.py', 'np.testing.assert_allclose(x, y, rtol=1e-7, atol=0)', 'np.testing.assert_allclose(x, y, rtol=1e-2, atol=1)',
    'rtol from 1e-7 to 1e-2, atol from 0 to 1'],
  ['a.py', 'self.assertAlmostEqual(x, 5, places=7)', 'self.assertAlmostEqual(x, 5, places=1)', 'places from 7 to 1'],
  ['a.py', 'self.assertAlmostEqual(x, 5, delta=0.1)', 'self.assertAlmostEqual(x, 5, delta=3)', 'delta from 0.1 to 3'],
])('emits only TOLERANCE_CHANGED in %s for %s', async (path, before, after, hint) => {
  expect(await review(path, before, after)).toMatchObject([
    { kind: 'TOLERANCE_CHANGED', path, reviewHint: expect.stringContaining(hint) }])
})

it('names both calls and points at the new one', async () => {
  expect(await review('a.py', 'assert x == approx(5, rel=1e-6)', 'y = 1\nassert x == approx(5, rel=0.1)')).toEqual([{
    kind: 'TOLERANCE_CHANGED', path: 'a.py', line: 3,
    message: 'Tolerance changed in test_checkout from `approx(5, rel=1e-6)` to `approx(5, rel=0.1)`',
    reviewHint: 'Tolerance changed: rel from 1e-6 to 0.1. Confirm the check would still catch a wrong result.',
  }])
})

it.each([
  ['a.ts', 'expect(x).toBe(5)', 'expect(x).toBeCloseTo(5, 1)'],
  ['a.py', 'assert x == 5', 'assert x == pytest.approx(5, abs=1)'],
])('emits TOLERANCE_CHANGED in %s when an exact check becomes approximate', async (path, before, after) => {
  expect(await review(path, before, after)).toMatchObject([
    { kind: 'TOLERANCE_CHANGED', reviewHint: expect.stringContaining('exact') }])
  expect(await review(path, after, before)).toEqual([])
})

it.each([
  ['a.ts', "await expect(page.locator('#total')).toHaveText('5')", "await expect(page.locator('body')).toHaveText('5')", true],
  ['a.ts', "page.getByRole('dialog').getByText('ok').click(); assert(x)", "page.getByText('ok').click(); assert(x)", false],
  ['a.ts', "expect(page.getByRole('button', { name: 'Pay' })).toBeVisible()", "expect(page.getByRole('button')).toBeVisible()", false],
  ['a.ts', "expect(screen.getByTestId('total')).toBeVisible()", "expect(screen.getByLabelText('total')).toBeVisible()", false],
  ['a.ts', "expect(document.querySelector('.a')).toBeTruthy()", "expect(document.querySelector('*')).toBeTruthy()", true],
  ['a.ts', "expect(root.querySelectorAll<HTMLElement>('.a')).toHaveLength(1)", "expect(root.querySelectorAll<HTMLElement>('html')).toHaveLength(1)", true],
  ['a.py', "expect(page.get_by_test_id('total')).to_be_visible()", "expect(page.locator('body')).to_be_visible()", true],
])('emits only LOCATOR_CHANGED in %s for %s', async (path, before, after, broad) => {
  const items = await review(path, before, after)
  expect(items).toMatchObject([{ kind: 'LOCATOR_CHANGED', path }])
  expect(items[0]!.reviewHint.includes('whole page')).toBe(broad)
})

it('names both locators, preferring the one that widened', async () => {
  const [item] = await review('a.ts', "page.locator('#a').click()\nexpect(page.locator('#b')).toHaveText('x')",
    "page.locator('#c').click()\nexpect(page.locator('body')).toHaveText('x')")
  expect(item).toEqual({ kind: 'LOCATOR_CHANGED', path: 'a.ts', line: 2,
    message: "Locator changed in checkout from `locator('#b')` to `locator('body')`",
    reviewHint: "`locator('body')` can match the whole page. Confirm the test still targets the element that `locator('#b')` selected." })
})

it.each([
  ['a.ts', 'expect(x).toBe(5)', 'expect(x).toBe(6)'],
  ['a.ts', "assert.strictEqual(x, 'a')", "assert.strictEqual(x, 'b')"],
  ['a.ts', 'expect(x).toBe(5)', 'expect(x).toBeGreaterThan(0)'],
  ['a.ts', 'expect(errors).toEqual([])', "expect(errors).toEqual(['boom'])"],
  ['a.ts', "expect(x).toEqual(load('full.json'))", "expect(x).toEqual(load('small.json'))"],
  ['a.ts', 'expect(x).toEqual(FULL)', 'expect(x).toEqual(SMALL)'],
  ['a.ts', 'expect(x).toBe(5)', 'expect(x).toBe(6); expect(y).toBe(1)'],
  ['a.py', 'assert x == 5', 'assert x == 6'],
  ['a.py', 'assert 5 == x', 'assert 6 == x'],
  ['a.py', "assert x == {'a': 1, 'b': [1, 2]}", "assert x == {'a': 1, 'b': [1]}"],
  ['a.py', 'self.assertEqual(x, "a")', 'self.assertEqual(x, "b")'],
])('emits only EXPECTED_VALUE_CHANGED in %s for %s', async (path, before, after) => {
  expect(await kinds(path, before, after)).toEqual(['EXPECTED_VALUE_CHANGED'])
})

it('names the old and new value', async () => {
  expect(await review('a.ts', 'expect(x).toEqual({ a: { b: 1 }, c: 2 })', 'expect(x).toEqual({ a: { b: 9 }, c: 2 })')).toEqual([{
    kind: 'EXPECTED_VALUE_CHANGED', path: 'a.ts', line: 1,
    message: 'Expected value changed in checkout: a.b from `1` to `9`',
    reviewHint: 'Confirm the behavior was meant to change, and that the expectation was not edited to match a bug.',
  }])
})

it.each([
  ['the part of a long value that differs', `expect(x).toBe('${'a'.repeat(100)}/v1')`, `expect(x).toBe('${'a'.repeat(100)}/v2')`, /`\.\.\.a+\/v1'` to `\.\.\.a+\/v2'`$/],
  ['both arrays when elements were removed', "expect(x).toEqual(['a', 'b'])", "expect(x).toEqual(['b'])", /from `\['a', 'b'\]` to `\['b'\]`$/],
  ['a multi-line value on one line', 'expect(x).toBe(f(\n  1,\n))', 'expect(x).toBe(f(\n  2,\n))', /from `f\(1\)` to `f\(2\)`$/],
])('quotes %s', async (_, before, after, message) => {
  expect((await review('a.ts', before, after))[0]!.message).toMatch(message)
})

// Adapted from microsoft/vscode#327841: the test is renamed and both objects lose the same keys.
it('names the keys dropped from the expected object when the actual object shrinks with it', async () => {
  const test = (name: string, input: string, actual: string, expected: string) => `test('${name}', async () => {
  acceptedInputValues.push(${input});
  await service.updateApiKey('custom-vendor', 'Custom Group');
  const group = updateCalls[0]?.to;
  const key = typeof group?.apiKey === 'string' ? group.apiKey : '';
  assert.deepStrictEqual({
    value: await secrets.get(key)${actual}
  }, {
    value: 'new-api-key'${expected}
  });
})`
  const change = diff('a.test.ts',
    test('stores the new secret', "'new-api-key'", ',\n    settings: group?.settings,\n    identity: { name: group?.name }',
      ",\n    settings: { model: { temperature: 0.7 } },\n    identity: { name: 'Custom Group' }"),
    test('trims the new secret', "'new-api-key\\r\\n'", '', ''))
  expect(await analyze(change)).toEqual([])
  expect(await needsReview(change)).toEqual([{
    kind: 'EXPECTED_VALUE_CHANGED', path: 'a.test.ts', line: 6,
    message: 'Expected value narrowed in trims the new secret: no longer checks settings, identity',
    reviewHint: 'Confirm that settings, identity are still checked elsewhere or no longer needed.',
  }])
})

it.each([
  ['layout, comments, quotes, and trailing commas', 'a.ts', "expect(x).toEqual({ a: 'b', c: [1, f(2)] })",
    'expect(x).toEqual({\n  // why\n  "a": "b",\n  c: [1, f(\n    2,\n  ),],\n})'],
  ['Python layout and quotes', 'a.py', "assert x == {'a': 'b'}", 'assert (\n  x == {  # why\n    "a": "b",\n  }\n)'],
  ['TypeScript assertions', 'a.ts', 'expect(x).toEqual({ a: 1 })', 'expect(x).toEqual({ a: 1 } as const)'],
  ['an equal tolerance', 'a.py', 'assert x == approx(5, rel=1e-3)', 'assert x == approx(5, rel=0.001)'],
  ['an explicit default', 'a.ts', 'expect(x).toBeCloseTo(5)', 'expect(x).toBeCloseTo(5, 2)'],
  ['numeric separators', 'a.ts', 'expect(x).toBe(1000)', 'expect(x).toBe(1_000)'],
  ['reordered assertions', 'a.ts', 'expect(x).toBe(1); expect(x).toBe(2)', 'expect(x).toBe(2); expect(x).toBe(1)'],
  ['reordered keys', 'a.ts', 'expect(x).toEqual({ a: 1, b: 2 })', 'expect(x).toEqual({ b: 2, a: 1 })'],
  ['added keys', 'a.ts', 'expect(x).toEqual({ a: 1 })', 'expect(x).toEqual({ a: 1, b: 2 })'],
  ['added assertions and locators', 'a.ts', "expect(page.locator('#a')).toBeVisible()",
    "expect(page.locator('#a')).toBeVisible(); expect(page.locator('body')).toBeVisible(); expect(y).toBeCloseTo(1, 1)"],
  ['setup edits', 'a.ts', 'const x = run(1); expect(x).toBe(5)', 'const x = run({ retries: 3 }); expect(x).toBe(5)'],
  ['a new input and result', 'a.ts', 'expect(add(1, 2)).toBe(3)', 'expect(add(2, 2)).toBe(4)'],
  ['a renamed local', 'a.ts', 'const want = f(); expect(x).toEqual(want.y)', 'const expected = f(); expect(x).toEqual(expected.y)'],
  ['a renamed subject', 'a.ts', 'expect(res).toEqual({ a: 1 })', 'expect(result).toEqual({ a: 1 })'],
  ['a new locator root', 'a.ts', "expect(getByText('a')).toBeVisible()", "expect(screen.getByText('a')).toBeVisible()"],
  ['unrelated filters', 'a.ts', 'assert(items.filter(a))', 'assert(items.filter(b))'],
])('emits nothing for %s', async (_, path, before, after) => {
  expect(await review(path, before, after)).toEqual([])
})

it('emits at most one item per kind and test', async () => {
  const before = "expect(a).toBe(1); expect(b).toEqual({ c: 1, d: 2 }); expect(e).toBeCloseTo(1, 5); expect(f).toBeCloseTo(1, 5)\n" +
    "page.locator('#a').click(); page.locator('#b').click()"
  const after = before.replace(/1/g, '7').replace('d: 2', 'd: 3').replace(/, 5/g, ', 0').replace(/#/g, '.')
  expect((await kinds('a.ts', before, after)).sort()).toEqual(['EXPECTED_VALUE_CHANGED', 'LOCATOR_CHANGED', 'TOLERANCE_CHANGED'])
})

it('emits nothing for a test that already lost assertions', async () => {
  const before = "expect(a).toBe(1); expect(b).toBeCloseTo(1, 5); expect(page.locator('#a')).toBeVisible(); assert(z)"
  const after = "expect(a).toBe(2); expect(b).toBeCloseTo(1, 0); expect(page.locator('body')).toBeVisible()"
  const change = diff('a.ts', js(before), js(after))
  expect(await analyze(change)).toMatchObject([{ rule: 'ASSERTS_REMOVED' }])
  expect(await needsReview(change)).toEqual([])
})

it('does not repeat an ASSERT_WEAKENED finding', async () => {
  const raises = (type: string) => py(`with pytest.raises(${type}):\n        run()`)
  const change = diff('a.py', raises('ValueError'), raises('Exception'))
  expect(await analyze(change)).toMatchObject([{ rule: 'ASSERT_WEAKENED' }])
  expect(await needsReview(change)).toEqual([])
})

it('reports an edit in a shared helper once', async () => {
  const source = (digits: number, total: number) => `function check(x) { expect(x.a).toBeCloseTo(1, ${digits}); expect(x.b).toBe(${total}) }\n` +
    "test('one', () => { check(a) })\ntest('two', () => { check(b) })"
  const items = await needsReview(diff('a.test.ts', source(5, 1), source(1, 2)))
  expect(items.map(i => [i.kind, i.line]).sort()).toEqual([['EXPECTED_VALUE_CHANGED', 1], ['TOLERANCE_CHANGED', 1]])
})

it('ignores edits in a copy, because the original test is still there', async () => {
  const copy: FileDiff = { ...diff('b.test.ts', js('expect(x).toBe(5)'), js('expect(x).toBe(6)')),
    status: 'C', oldPath: 'a.test.ts', similarity: 90 }
  expect(await needsReview(copy)).toEqual([])
})
