import { expect, it } from 'vitest'
import type { FileDiff } from '../src/types.js'
import { workflow } from './fixtures/cases.js'
import { analyze, diff } from './fixtures/diff.js'

const actions = '.github/workflows/check.yml'
const severities = async (...files: FileDiff[]) => (await analyze(...files)).map(f => f.severity)
const bypass = (command: string) => severities(diff(actions, workflow('make'), workflow(command)))

it.each([
  'npm test || true', '"pytest || true"', 'pytest -q || true', 'npx playwright test || true', 'npm run test:e2e; true',
  'cd web && yarn test 2>&1 | tee log || true', './scripts/run-tests.sh || true', 'go test ./... || true',
  '|\n          pytest \\\n            -q || true', '>\n          npx jest\n          || true',
])('keeps a bypass over tests an error: %s', async command => {
  expect(await bypass(command)).toEqual(['error'])
})

it.each([
  'sudo timeout -k 5s 20s dpkg --configure -a || true', 'npx playwright install chromium || true',
  'pip install pytest || true', 'test -f .env || true', '|\n          npm test\n          docker rm db || true',
])('reports a bypass over other commands as a warning: %s', async command => {
  expect(await bypass(command)).toEqual(['warning'])
})

it('finds the test script after global options of a package manager', async () => {
  for (const command of ['npm --prefix web test', 'npm --workspace web test', 'npm -w web test',
    'yarn --cwd web test', 'pnpm -C web test', 'pnpm -w test', 'pnpm --workspace-root test']) expect(await bypass(command + ' || true'), command).toEqual(['error'])
  expect(await bypass('npm --prefix web ci || true')).toEqual(['warning'])
  expect(await bypass('npm --prefix test ci || true')).toEqual(['warning'])
})

it('does not let an old harmless bypass hide a new one over tests', async () => {
  const cleanup = '\n      - run: docker rm db || true'
  expect(await severities(diff(actions, workflow('npm test') + cleanup, workflow('npm test || true') + cleanup)))
    .toEqual(['error'])
})

const body = "it('adds', () => { expect(add(1, 2)).toBe(3) })\n"
const python = 'def test_adds():\n    assert add(1, 2) == 3\n'
const renamed = (oldPath: string, path: string, content: string): FileDiff =>
  ({ ...diff(path, content, content), status: 'R', oldPath, similarity: 100 })

it.each([
  ['tests/math.test.ts', 'tests/math.test-disabled.ts', body],
  ['tests/math.test.ts', 'tests/disabled/math.ts', body],
  ['src/__tests__/math.ts', 'src/disabled/math.ts', body],
  ['tests/test_math.py', 'tests/math_disabled.py', python],
])('reports %s renamed to %s, also as a delete plus an add', async (oldPath, path, content) => {
  const expected = [{ rule: 'TEST_DELETED', severity: 'error', path: oldPath,
    message: `Test file moved out of the test runner's reach: ${oldPath} -> ${path}` }]
  expect(await analyze(renamed(oldPath, path, content))).toMatchObject(expected)
  expect(await analyze(diff(oldPath, content, null), diff(path, null, content))).toMatchObject(expected)
})

it.each([
  ['tests/math.test.ts', 'tests/arithmetic.spec.ts', body],
  ['tests/a.test.ts', 'test/a.test.ts', body],
  ['test/math.js', 'test/sum.js', body],
  ['tests/test_math.py', 'tests/math_test.py', python],
])('accepts %s renamed to %s', async (oldPath, path, content) => {
  expect(await analyze(renamed(oldPath, path, content))).toEqual([])
})

const js = (line: string) => `it('a', () => {\n  ${line}\n})\n`
const py = (line: string) => `def test_a():\n    ${line}\n`

it.each([
  ['a.test.ts', js, 'expect(add(1, 2)).toBe(3)', 'expect(true).toBe(true)'],
  ['a.test.ts', js, 'expect(add(1, 2)).toBe(3)', 'expect(x).toBe(x)'],
  ['a.test.ts', js, 'expect(add(1, 2)).toBe(3)', 'assert.ok(true)'],
  ['test_a.py', py, 'assert add(1, 2) == 3', 'assert True'],
  ['test_a.py', py, 'assert add(1, 2) == 3', 'assert x == x'],
])('in %s, reports "%#" replaced by a tautology', async (path, source, before, after) => {
  expect(await analyze(diff(path, source(before), source(after)))).toMatchObject([
    { rule: 'ASSERT_WEAKENED', severity: 'warning', line: 2, message: expect.stringContaining('tautology') }])
})

it.each([
  // It was already there.
  ['expect(true).toBe(true)\n  expect(a).toBe(1)', 'expect(true).toBe(true)\n  expect(a).toBe(2)'],
  // Nothing was replaced.
  ['expect(a).toBe(1)', 'expect(a).toBe(1)\n  expect(true).toBe(true)'],
  ['expect(ready).toBe(1)', 'expect(isReady()).toBe(true)'],
  ['expect(a).toBe(1)', 'expect(next()).toBe(next())'],
])('does not call "%s" -> "%s" a new tautology', async (before, after) => {
  expect(await analyze(diff('a.test.ts', js(before), js(after)))).toEqual([])
})
