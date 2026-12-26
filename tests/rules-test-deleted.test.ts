import { expect, it } from 'vitest'
import { js, py } from './fixtures/cases.js'
import { analyze, diff } from './fixtures/diff.js'

const jsKept = js('assert(x)')
const jsLost = '\nit("lost", () => assert(y))'
const pyKept = '\n' + py('assert x')
const pyLost = '\ndef test_lost():\n    assert y'
const gone = (path: string) => diff(path, 'value = 1', null)
const severities = async (...files: Parameters<typeof analyze>) =>
  (await analyze(...files)).map(f => [f.rule, f.severity])

const cases = [
  ['tests/a.test.ts', "import { y } from '../src/y'\n", 'src/y.ts', jsKept, jsLost],
  ['tests/a.test.ts', "import { y } from '../src/y.js'\n", 'src/y.ts', jsKept, jsLost],
  ['tests/a.test.js', "const { y } = require('../src/y')\n", 'src/y/index.js', jsKept, jsLost],
  ['pkg/tests/test_a.py', 'from ..y import y', 'pkg/y.py', pyKept, pyLost],
  ['tests/test_a.py', 'from pkg.y import y', 'src/pkg/y.py', pyKept, pyLost],
  ['tests/test_a.py', 'from pkg import y', 'pkg/y.py', pyKept, pyLost],
] as const

it.each(cases)('in %s, "%s" downgrades a deletion only when %s is deleted too',
  async (path, source, target, kept, lost) => {
    const change = diff(path, source + kept + lost, kept)
    const warning = [['TEST_DELETED', 'warning']]
    expect(await severities(change, gone(target))).toEqual(warning)
    expect(await severities(gone(target), change)).toEqual(warning)
    expect(await severities(change)).toEqual([['TEST_DELETED', 'error']])
    // Deleting the whole test file follows the same correlation.
    const removed = diff(path, source + kept, null)
    expect(await severities(removed, gone(target))).toEqual(warning)
    expect(await severities(removed)).toEqual([['TEST_DELETED', 'error']])
    // An unrelated production deletion does not explain the lost test.
    expect(await severities(change, gone('other/z' + target.slice(target.lastIndexOf('.')))))
      .toEqual([['TEST_DELETED', 'error']])
  })

it('does not treat a renamed or modified import target as deleted', async () => {
  const change = diff('a.test.ts', "import './y'\n" + jsKept + jsLost, jsKept)
  const source = 'export const y = 1'
  expect(await severities(change, { ...diff('z.ts', source, source), status: 'R', oldPath: 'y.ts', similarity: 100 }))
    .toEqual([['TEST_DELETED', 'error']])
  expect(await severities(change, diff('y.ts', source, 'export const y = 2'))).toEqual([['TEST_DELETED', 'error']])
})

it('reads imports from the old version, not from the new one', async () => {
  const change = diff('a.test.ts', jsKept + jsLost, "import './y'\n" + jsKept)
  expect(await severities(change, gone('y.ts'))).toEqual([['TEST_DELETED', 'error']])
})

it('keeps a replaced test as a warning because the count did not fall', async () => {
  const change = diff('a.test.ts', "import './y'\n" + jsKept + jsLost, jsKept + '\nit("new", () => assert(z))')
  expect(await severities(change)).toEqual([['TEST_DELETED', 'warning']])
})

it.each([
  ['foo.js', 'error'], ['foo/index.js', 'warning'],
])('resolves a trailing-slash import to the directory index when %s is deleted', async (target, severity) => {
  const change = diff('a.test.js', "const y = require('./foo/')\n" + jsKept + jsLost, jsKept)
  expect(await severities(change, gone(target))).toEqual([['TEST_DELETED', severity]])
})
