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
    message: 'Tolerance loosened in test_checkout from `approx(5, rel=1e-6)` to `approx(5, rel=0.1)`',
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
  ['a.ts', "expect(page.getByTestId('total')).toBeVisible()", "expect(page.locator('.total')).toBeVisible()", false],
  ['a.ts', "expect(screen.getByRole('status')).toBeTruthy()", "expect(document.querySelector('#status')).toBeTruthy()", false],
  ['a.ts', "expect(page.locator('.row').filter({ hasText: 'Ann' })).toBeVisible()", "expect(page.locator('.row')).toBeVisible()", false],
  ['a.ts', "expect(page.locator('.row').nth(2)).toBeVisible()", "expect(page.locator('.row')).toBeVisible()", false],
  ['a.ts', "expect(page.locator('.row', { hasText: 'Ann' }).first()).toBeVisible()", "expect(page.locator('.row').first()).toBeVisible()", false],
  ['a.ts', "expect(page.getByText('Pay', { exact: true })).toBeVisible()", "expect(page.getByText('Pay')).toBeVisible()", false],
  ['a.ts', "expect(screen.getByText('Pay')).toBeVisible()", "expect(screen.getByText('Pay', { exact: false })).toBeVisible()", false],
  ['a.ts', "expect(screen.getByText('Pay')).toBeVisible()", "expect(screen.getByText(/.*/)).toBeVisible()", true],
  ['a.ts', "expect(page.locator('button#pay')).toBeVisible()", "expect(page.locator('button')).toBeVisible()", false],
  ['a.ts', "expect(page.locator('[data-testid=\"pay\"]')).toBeVisible()", "expect(page.locator('div')).toBeVisible()", false],
  ['a.ts', "expect(page.locator('.card .title')).toBeVisible()", "expect(page.locator('.title')).toBeVisible()", false],
  ['a.ts', "expect(page.locator('.card > .title')).toBeVisible()", "expect(page.locator('.card .title')).toBeVisible()", false],
  ['a.ts', "expect(page.locator('div.title')).toBeVisible()", "expect(page.locator('.title')).toBeVisible()", false],
  ['a.ts', "expect(page.locator('#a')).toBeVisible()", "expect(page.locator('#a, #b')).toBeVisible()", false],
  ['a.ts', "expect(page.locator('#a').locator('.b')).toBeVisible()", "expect(page.locator('.b')).toBeVisible()", false],
  ['a.py', "expect(page.get_by_role('button', name='Pay')).to_be_visible()", "expect(page.get_by_role('button')).to_be_visible()", false],
  ['a.py', "expect(page.locator('.row').first).to_be_visible()", "expect(page.locator('.row')).to_be_visible()", false],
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
    message: "Locator broadened in checkout from `locator('#b')` to `locator('body')`",
    reviewHint: "`locator('body')` can match the whole page. Confirm the test still targets the element that `locator('#b')` selected." })
})

it.each([
  ['a test ID', "page.getByTestId('old')", "page.getByTestId('new')"],
  ['an ID', "page.locator('#old-id')", "page.locator('#new-id')"],
  ['a class', "page.locator('.btn-old')", "page.locator('.btn-new')"],
  ['a class and its tag', "page.locator('div.btn-old')", "page.locator('.btn-new')"],
  ['a role name', "page.getByRole('button', { name: 'Pay' })", "page.getByRole('button', { name: 'Buy' })"],
  ['another query family', "page.getByRole('button', { name: 'Pay' })", "page.getByText('Pay')"],
  ['a test ID as an attribute', "page.getByTestId('pay')", "page.locator('[data-testid=pay]')"],
  ['a test ID attribute as an ID', "page.locator('[data-testid=pay]')", "page.locator('#pay')"],
  ['a chain as one selector', "page.locator('#a').locator('.b')", "page.locator('#a .b')"],
  ['options as a filter', "page.locator('.a', { hasText: 'x' })", "page.locator('.a').filter({ hasText: 'x' })"],
  ['nth for first', "page.locator('.a').first()", "page.locator('.a').nth(0)"],
  ['a position for a test ID', "page.getByTestId('row').nth(2)", "page.getByTestId('row-2')"],
  ['a template string', "page.locator('#row-1')", 'page.locator(`#row-${i}`)'],
  ['an unknown selector', "page.locator('#a .b')", 'page.locator(ROW)'],
  ['a catch-all for another', "page.locator('html')", "page.locator('body')"],
  ['a redundant body', "page.locator('body').locator('.a')", "page.locator('.a')"],
  ['a timeout', "page.locator('.a', { timeout: 5 })", "page.locator('.a')"],
  ['a class for an ID', "page.locator('.a')", "page.locator('#a')"],
  ['a semantic query', "page.locator('.a')", "page.getByRole('button')"],
  ['an extra filter', "page.locator('.a')", "page.locator('.a').filter({ hasText: 'x' })"],
  ['an extra option', "page.getByRole('button')", "page.getByRole('button', { name: 'Pay' })"],
  ['an extra ancestor', "page.locator('.a')", "page.locator('main .a')"],
  ['a specific element', "page.locator('body')", "page.locator('#a')"],
])('ignores a locator edited to %s', async (_, before, after) => {
  const body = (locator: string) => `expect(${locator}).toBeVisible()`
  expect(await review('a.ts', body(before), body(after))).toEqual([])
})

it('compares each locator with the one it replaced', async () => {
  // The two are swapped and renamed, but neither is broader.
  expect(await review('a.ts', "page.getByTestId('pay').click(); assert(page.locator('.total'))",
    "page.locator('.total-sum').click(); assert(page.getByTestId('pay-now'))")).toEqual([])
})

const long = 'Payment failed because the card has expired'
it.each([
  ['narrowed', 'a.ts', "expect(x).toEqual(['a', 'b'])", "expect(x).toEqual(['b'])"],
  ['narrowed', 'a.ts', 'expect(x).toEqual({ a: [1, 2] })', 'expect(x).toEqual({ a: [1] })'],
  ['narrowed', 'a.ts', 'expect(x).toEqual(new Set([1, 2]))', 'expect(x).toEqual(new Set([1]))'],
  ['narrowed', 'a.ts', 'expect(x).toEqual({ a: 1, b: 2 })', 'expect(x).toEqual({ a: 1 })'],
  ['narrowed', 'a.ts', 'expect(x).toEqual({ a: { b: 1, c: 2 } })', 'expect(x).toEqual({ a: { b: 9 } })'],
  ['narrowed', 'a.ts', 'expect(x).toEqual({ a: 1, b: 2 })', 'expect(x).toEqual({})'],
  ['narrowed', 'a.ts', 'expect(x).toEqual({ ...base, a: 1 })', 'expect(x).toEqual({ ...base })'],
  ['narrowed', 'a.ts', 'expect(x).toEqual({ a: 1, b: 2 })', 'expect(x).toEqual(expect.objectContaining({ a: 1 }))'],
  ['narrowed', 'a.py', "assert x == {'a': 1, 'b': [1, 2]}", "assert x == {'a': 1, 'b': [1]}"],
  ['narrowed', 'a.py', "assert x == {'a', 'b'}", "assert x == {'a'}"],
  ['narrowed', 'a.py', 'assert (1, 2) == x', 'assert (1,) == x'],
  ['emptied', 'a.ts', "expect(x).toBe('a')", "expect(x).toBe('')"],
  ['emptied', 'a.ts', 'expect(x).toEqual([1])', 'expect(x).toEqual([])'],
  ['emptied', 'a.ts', 'expect(x).toBe(5)', 'expect(x).toBe(null)'],
  ['emptied', 'a.ts', 'expect(x).toEqual({ a: 1 })', 'expect(x).toEqual(undefined)'],
  ['emptied', 'a.ts', "expect(x).toEqual({ a: 'b' })", "expect(x).toEqual({ a: '' })"],
  ['emptied', 'a.py', "assert x == 'a'", 'assert x == None'],
  ['emptied', 'a.py', "assert x == {'a'}", 'assert x == set()'],
  ['wildcard', 'a.ts', 'expect(x).toMatch(/^Total: \\d+$/)', 'expect(x).toMatch(/.*/)'],
  ['wildcard', 'a.ts', 'expect(x).toEqual({ id: 7 })', 'expect(x).toEqual({ id: expect.any(Number) })'],
  ['wildcard', 'a.ts', 'expect(x).toEqual({ a: { b: 1 } })', 'expect(x).toEqual({ a: expect.anything() })'],
  ['wildcard', 'a.ts', "expect(x).toEqual('abc')", 'expect(x).toEqual(expect.stringMatching(/.+/))'],
  ['wildcard', 'a.py', "assert x == {'id': 7}", "assert x == {'id': mock.ANY}"],
  ['wildcard', 'a.py', "self.assertRegex(x, r'^a+$')", "self.assertRegex(x, r'.*')"],
  ['wildcard', 'a.py', "with pytest.raises(ValueError, match='bad'):\n    f()", "with pytest.raises(ValueError, match='.*'):\n    f()"],
  ['shortened', 'a.ts', `expect(x).toContain('${long}')`, "expect(x).toContain('Payment')"],
  ['shortened', 'a.ts', `expect(x).toMatch(/^${long}$/)`, 'expect(x).toMatch(/failed.*/)'],
  ['shortened', 'a.ts', `expect(x).toBe('${long}')`, "expect(x).toBe('Oops')"],
])('emits only EXPECTED_VALUE_CHANGED for a value that is %s in %s: %s', async (how, path, before, after) => {
  const items = await review(path, before, after)
  expect(items).toMatchObject([{ kind: 'EXPECTED_VALUE_CHANGED', path, message: expect.stringContaining(how) }])
  expect(await review(path, after, before)).toEqual([])
})

it.each([
  ['a string', 'a.ts', "expect(x).toBe('foo')", "expect(x).toBe('bar')"],
  ['a version', 'a.ts', "expect(x).toBe('1.2.3')", "expect(x).toBe('1.3.0')"],
  ['a shorter version', 'a.ts', "expect(x).toBe('1.2.3-beta.1')", "expect(x).toBe('1.2.3')"],
  ['a number', 'a.ts', 'expect(x).toBe(100)', 'expect(x).toBe(200)'],
  ['a zero', 'a.ts', 'expect(x).toBe(5)', 'expect(x).toBe(0)'],
  ['a boolean', 'a.ts', 'expect(x).toBe(true)', 'expect(x).toBe(false)'],
  ['a bound', 'a.ts', 'expect(x).toBeGreaterThan(5)', 'expect(x).toBeGreaterThan(0)'],
  ['a sentence', 'a.ts', `expect(x).toBe('${long}')`, "expect(x).toBe('The card has expired, so payment failed')"],
  ['a nested value', 'a.ts', 'expect(x).toEqual({ a: { b: 1 }, c: 2 })', 'expect(x).toEqual({ a: { b: 9 }, c: 2 })'],
  ['a renamed key', 'a.ts', 'expect(x).toEqual({ a: 1, b: 2 })', 'expect(x).toEqual({ a: 1, c: 2 })'],
  ['an array element', 'a.ts', 'expect(x).toEqual([1, 2])', 'expect(x).toEqual([1, 3])'],
  ['reordered elements', 'a.ts', "expect(x).toEqual(['a', null])", "expect(x).toEqual([null, 'a'])"],
  ['a prepended element', 'a.ts', 'expect(x).toEqual([{ a: 1, b: 2 }])', 'expect(x).toEqual([{ a: 0 }, { a: 1, b: 2 }])'],
  ['a spread', 'a.ts', 'expect(x).toEqual([1, 2])', 'expect(x).toEqual([...ALL])'],
  ['an object spread', 'a.ts', 'expect(x).toEqual({ a: 1, b: 2 })', 'expect(x).toEqual({ ...base })'],
  ['a constant', 'a.ts', 'expect(x).toEqual({ a: 1, b: 2 })', 'expect(x).toEqual(EXPECTED)'],
  ['a matcher setting', 'a.ts', "expect(x).toHaveText('a', { timeout: 5, ignoreCase: true })", "expect(x).toHaveText('a', { ignoreCase: true })"],
  ['a negated check', 'a.ts', 'expect(x).not.toEqual({ a: 1, b: 2 })', 'expect(x).not.toEqual({ a: 1 })'],
  ['a dot', 'a.ts', "expect(x).toBe('a')", "expect(x).toBe('.')"],
  ['a Python number', 'a.py', 'assert x == 5', 'assert x == 6'],
  ['a Python status', 'a.py', 'assert 200 == x', 'assert 404 == x'],
  ['a Python string', 'a.py', 'self.assertEqual(x, "a")', 'self.assertEqual(x, "b")'],
])('ignores a routine update of %s', async (_, path, before, after) => {
  expect(await review(path, before, after)).toEqual([])
})

it.each([
  ['a.ts', 'expect(x).toBeCloseTo(0.3, 1)', 'expect(x).toBeCloseTo(0.3, 5)'],
  ['a.ts', 'expect(x).toBeCloseTo(0.3, 1)', 'expect(x).toBeCloseTo(0.3)'],
  ['a.ts', 'assert.closeTo(x, 5, 2)', 'assert.closeTo(x, 5, 0.1)'],
  ['a.ts', 'expect(x).not.toBeCloseTo(5, 5)', 'expect(x).not.toBeCloseTo(5, 1)'],
  ['a.ts', 'expect(x).toBeGreaterThan(5)', 'expect(x).toBeCloseTo(5, 1)'],
  ['a.py', 'assert x == approx(5, rel=0.1)', 'assert x == approx(5, rel=1e-6)'],
  ['a.py', 'assert x == approx(5, abs=1)', 'assert x == approx(5)'],
  // An explicit `abs` turns the default `rel` off.
  ['a.py', 'assert x == approx(5)', 'assert x == approx(5, abs=1e-9)'],
  ['a.py', 'assert x == approx(5, rel=1e-6)', 'assert x == approx(5, rel=None)'],
  ['a.py', 'assert x == approx(5, rel=TOL)', 'assert x == approx(5, rel=OTHER)'],
  ['a.py', 'assert np.allclose(x, 5, rtol=1e-2, atol=1e-8)', 'assert np.allclose(x, 5, rtol=1e-7, atol=1e-6)'],
  ['a.py', 'np.testing.assert_allclose(x, y, rtol=1e-2)', 'np.testing.assert_allclose(x, y, rtol=1e-7)'],
  ['a.py', 'self.assertAlmostEqual(x, 5, places=1)', 'self.assertAlmostEqual(x, 5, places=7)'],
  ['a.py', 'self.assertAlmostEqual(x, 5, places=1)', 'self.assertAlmostEqual(x, 5, delta=0.001)'],
  ['a.py', 'self.assertNotAlmostEqual(x, 5, places=7)', 'self.assertNotAlmostEqual(x, 5, places=1)'],
])('ignores a tolerance in %s that is not looser: %s', async (path, before, after) => {
  expect(await review(path, before, after)).toEqual([])
})

it.each([
  ['a.py', 'self.assertAlmostEqual(x, 5, places=3)', 'self.assertAlmostEqual(x, 5, delta=0.5)'],
  ['a.py', 'assert np.allclose(x, 5, rtol=1e-7, atol=1e-6)', 'assert np.allclose(x, 5, rtol=1e-2, atol=1e-8)'],
  ['a.py', 'assert x == 5', 'assert math.isclose(x, 5, abs_tol=1)'],
  ['a.ts', 'expect(x).toBe(5)', 'expect(x).toBeCloseTo(5.2, 1)'],
  ['a.ts', 'expect(x).not.toBeCloseTo(5, 1)', 'expect(x).not.toBeCloseTo(5, 5)'],
])('emits TOLERANCE_CHANGED in %s for %s', async (path, before, after) => {
  expect(await kinds(path, before, after)).toEqual(['TOLERANCE_CHANGED'])
})

it('describes an emptied value', async () => {
  expect(await review('a.ts', "expect(x).toEqual({ a: { b: 'c' }, d: 2 })", "expect(x).toEqual({ a: { b: '' }, d: 2 })")).toEqual([{
    kind: 'EXPECTED_VALUE_CHANGED', path: 'a.ts', line: 1,
    message: 'Expected value emptied in checkout: a.b from `"c"` to `""`',
    reviewHint: 'The assertion now checks less. Confirm that what it dropped is still checked elsewhere or no longer needed.',
  }])
})

it.each([
  ['the part of a long value that differs', `expect(x).toBe('${'a '.repeat(100)}')`, `expect(x).toBe('${'a '.repeat(50)}')`, /from `\.\.\.[a ]+\.\.\.` to `\.\.\.[a ]+'`$/],
  ['both arrays when elements were removed', "expect(x).toEqual(['a', 'b'])", "expect(x).toEqual(['b'])", /from `\['a', 'b'\]` to `\['b'\]`$/],
  ['a multi-line value on one line', 'expect(x).toEqual([\n  f(1),\n  2,\n])', 'expect(x).toEqual([\n  2,\n])', /from `\[f\(1\), 2\]` to `\[2\]`$/],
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
  const after = before.replace('toBe(1)', "toBe('')").replace(', d: 2', '').replace(/, 5/g, ', 0').replace(/#/g, '.')
  expect((await kinds('a.ts', before, after)).sort()).toEqual(['EXPECTED_VALUE_CHANGED', 'LOCATOR_CHANGED', 'TOLERANCE_CHANGED'])
})

it('emits nothing for a test that already lost assertions', async () => {
  const before = "expect(a).toBe(1); expect(b).toBeCloseTo(1, 5); expect(page.locator('#a')).toBeVisible(); assert(z)"
  const after = "expect(a).toBe(null); expect(b).toBeCloseTo(1, 0); expect(page.locator('body')).toBeVisible()"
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
  const source = (digits: number, total: string) => `function check(x) { expect(x.a).toBeCloseTo(1, ${digits}); expect(x.b).toEqual(${total}) }\n` +
    "test('one', () => { check(a) })\ntest('two', () => { check(b) })"
  const items = await needsReview(diff('a.test.ts', source(5, '[1, 2]'), source(1, '[1]')))
  expect(items.map(i => [i.kind, i.line]).sort()).toEqual([['EXPECTED_VALUE_CHANGED', 1], ['TOLERANCE_CHANGED', 1]])
})

it('ignores edits in a copy, because the original test is still there', async () => {
  const copy: FileDiff = { ...diff('b.test.ts', js('expect(x).toBe(5)'), js('expect(x).toBe(null)')),
    status: 'C', oldPath: 'a.test.ts', similarity: 90 }
  expect(await needsReview(copy)).toEqual([])
})

const many = (count: number, body: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => `test('t${i}', () => { ${body(i)} })`).join('\n')

it('keeps three items per kind and file, and says how many it left out', async () => {
  const exact = (i: number) => `expect(x${i}).toBeCloseTo(${i}, 5); expect(y${i}).toEqual([1, 2])`
  const loose = (i: number) => `expect(x${i}).toBeCloseTo(${i}, 1); expect(y${i}).toEqual([1${i < 3 ? '' : ', 2'}])`
  const change = (path: string) => diff(path, many(8, exact), many(8, loose))
  const items = await needsReview(change('a.test.ts'), change('b.test.ts'))
  for (const path of ['a.test.ts', 'b.test.ts']) {
    const of = (kind: string) => items.filter(item => item.path === path && item.kind === kind)
    const tolerances = of('TOLERANCE_CHANGED')
    expect(tolerances.map(item => item.line)).toEqual([1, 2, 3])
    expect(tolerances.map(item => item.message.endsWith(' (+5 more in this file)'))).toEqual([false, false, true])
    expect(tolerances[2]!.reviewHint).toMatch(/ Also review lines 4, 5, 6 and 2 more\.$/)
    // Exactly three need no cap.
    expect(of('EXPECTED_VALUE_CHANGED').map(item => item.message.includes('more in this file'))).toEqual([false, false, false])
  }
  expect(items).toHaveLength(12)
  expect(await needsReview(change('a.test.ts'), change('b.test.ts'))).toEqual(items)
})
