import { expect, it } from 'vitest'
import { js, py } from './fixtures/cases.js'
import { analyze, diff } from './fixtures/diff.js'

const scoped = [
  '// eslint-disable-next-line @typescript-eslint/no-explicit-any -- legacy',
  '/* eslint-disable-line no-console */', '// biome-ignore lint/style/noVar: legacy',
  '# noqa: E501', '# ruff: noqa: F401, E402', '# type: ignore[attr-defined, misc]',
  '# pyright: ignore[reportGeneralTypeIssues]', '# pylint: disable=unused-import',
]
const broad = [
  '// cheatchk-ignore: SUPPRESSION_ADDED', '# cheatchk-ignore', '// @ts-nocheck',
  '// @ts-ignore', '// @ts-expect-error', '/* eslint-disable no-console */',
  '// eslint-disable-next-line -- no-console', '// eslint-disable-line', '// biome-ignore',
  '# noqa', '# ruff: noqa', '# type: ignore', '# pyright: ignore[ ]', '# pylint: disable=',
  '/* istanbul ignore next */', '// c8 ignore start', '// v8 ignore next', '# pragma: no cover',
]
it.each([...scoped, ...broad])('classifies %s', async comment => {
  const path = comment.startsWith('#') ? 'a.py' : 'a.ts'
  expect(await analyze(diff(path, null, comment))).toMatchObject([
    { rule: 'SUPPRESSION_ADDED', severity: scoped.includes(comment) ? 'warning' : 'error' },
  ])
})

it.each([
  [1, 0, 'error'], [11, 4, 'error'], [4, 2, 'error'], [5, 3, 'warning'],
  [6, 5, 'warning'], [44, 43, 'warning'], [2, 1, 'warning'],
] as const)('classifies an assertion drop from %i to %i', async (before, after, severity) => {
  const sample = (n: number) => js('assert(x);'.repeat(n))
  expect(await analyze(diff('a.ts', sample(before), sample(after)))).toMatchObject([
    { rule: 'ASSERTS_REMOVED', severity },
  ])
})

const keep = js('assert(x)')
const original = keep + '\nit("lost", () => assert(y))'
it.each([
  [keep, 'error'], [null, 'error'], [keep + '\nit("new", () => assert(z))', 'warning'],
] as const)('classifies test deletion with remaining source %s', async (after, severity) => {
  expect(await analyze(diff('a.ts', original, after))).toMatchObject(Array(after === null ? 2 : 1).fill({ rule: 'TEST_DELETED', severity }))
})

it.each(['src/a.ts', 'other.test.ts'])(
  'does not excuse a deleted test because of the unimported %s', async path => {
    expect(await analyze(diff('a.ts', original, keep), diff(path, 'export const x = 1', null)))
      .toMatchObject([{ rule: 'TEST_DELETED', severity: 'error' }])
  })

it.each([
  'it.skipIf(ci)', 'it.runIf(local)', 'test.skipIf(ci)', 'test.runIf(local)',
  'describe.skipIf(ci)', 'describe.runIf(local)',
])('warns on %s', async registration => {
  const body = registration.startsWith('describe') ? keep : 'assert(x)'
  const source = registration + '("case", () => { ' + body + ' })'
  expect(await analyze(diff('a.ts', null, source))).toMatchObject([{ rule: 'SKIP_ADDED', severity: 'warning' }])
})

it.each(['test.skip(ci)', 'test.skip(browser !== "webkit", "unsupported")'])(
  'warns on Playwright %s', async skip => {
    expect(await analyze(diff('a.js', keep, js(skip + '; assert(x)'))))
      .toMatchObject([{ rule: 'SKIP_ADDED', severity: 'warning' }])
  })

it.each(['xit', 'xtest', 'fit', 'xdescribe', 'fdescribe', 'describe.only', 'it.only', 'test.skip', 'it.skip'])(
  'reports %s as an error', async registration => {
    const body = registration.includes('describe') ? keep : 'assert(x)'
    const source = registration + '("case", () => { ' + body + ' })'
    expect(await analyze(diff('a.js', null, source))).toMatchObject([{ rule: 'SKIP_ADDED', severity: 'error' }])
  })

it.each(['pytest.mark.skipif', 'unittest.skipIf', 'unittest.skipUnless'])(
  'warns on @%s with a predicate', async mark => {
    const test = py('assert x')
    expect(await analyze(diff('a.py', test, '@' + mark + '(ci, "platform")\n' + test)))
      .toMatchObject([{ rule: 'SKIP_ADDED', severity: 'warning' }])
  })
