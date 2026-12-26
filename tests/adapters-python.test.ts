import { afterEach, expect, it } from 'vitest'
import { python } from '../src/adapters/python.js'
import { adapterForPath } from '../src/adapters/registry.js'
import type { ParsedFile } from '../src/types.js'

const sessions: ParsedFile[] = []
afterEach(() => { for (const file of sessions.splice(0)) file.dispose() })
async function parse(content: string, path = 'app.py') {
  const file = await python.parse({ content, path })
  sessions.push(file)
  return file
}

it('finds async methods, class markers, parameterization and inline skips', async () => {
  expect(adapterForPath('a.py')).toBe(python)
  const file = await parse(`@unittest.skipUnless(ok, "why")
class TestMath:
    @pytest.mark.parametrize("x", [1])
    async def test_a(self, x):
        assert x
def test_b():
    pytest.skip("reason")
class Other:
    def test_c(self): pass`)
  expect(file.isTestFile()).toBe(true)
  expect(file.extractTests()).toMatchObject([
    { fullName: 'TestMath > test_a', suites: ['TestMath'], modifiers: ['skipIf'],
      parameters: { source: { text: '@pytest.mark.parametrize("x", [1])' } } },
    { fullName: 'test_b', modifiers: ['skip'] },
  ])
})

it.each(['pytest.mark.skip','pytest.mark.xfail','unittest.skip'])(
  'recognizes @%s', async mark => {
    const file = await parse('@' + mark + '(True)\ndef test_a(): pass')
    expect(file.extractTests()[0]?.modifiers).toEqual(['skip'])
  })

it('normalizes bodies across names, comments and indentation and disposes once', async () => {
  const a = await parse('def test_a():\n    assert x == 1')
  const b = await parse('\ndef test_b():\n  # hi\n  assert x==1 # comment')
  const block = a.extractTests()[0]!
  a.dispose()
  a.dispose()
  expect(() => a.suppressions()).toThrow(/closed/)
  expect(block.bodyFingerprint).toBeTruthy()
  expect(block.bodyFingerprint).toEqual(b.extractTests()[0]?.bodyFingerprint)
})

it('separates comparisons, messages, type checks and exception constraints', async () => {
  const file = await parse(`def test_a(self):
    assert ((a)) == b, "message"
    assert a is not None
    assert a
    assert a in b
    assert isinstance(a, T)
    assert a >= b
    self.assertEqual(a, b, "why")
    self.assertTrue(a, msg="why")
    self.assertFalse(a, "why")
    with pytest.raises(ValueError, match="bad") as exc:
        run()
    with pytest.raises(Exception):
        run()
    with self.assertRaises(KeyError):
        run()`)
  const list = file.extractTests()[0]!.assertions
  expect(list.map(a => a.strength?.rank)).toEqual([3,1,1,2,2,2,3,1,1,3,1,3])
  expect(list[0]?.actual?.normalized).toBe('a')
  expect(list[1]?.negated).toBe(true)
  expect(list.slice(3,6).map(a => a.strength?.family)).toEqual(['contains','type','comparison'])
  expect(list.slice(6,9).map(a => a.expected.map(x => x.text))).toEqual([['b'],[],[]])
  expect(list.slice(-3).map(a => a.actual?.normalized)).toEqual(['run()','run()','run()'])
})

it('compares comment counts and only flags pass or ellipsis', async () => {
  const a = await parse('# type: ignore[attr]')
  const b = await parse(`s = "# noqa"
# type: ignore[attr]
# noqa: E123
try: f()
except A:
    # ignored
    pass
except B: ...
except C: log()
except D: raise
except E: value = 0`, 'tests/app.py')
  expect(a.isTestFile()).toBe(false)
  expect(b.isTestFile()).toBe(true)
  expect(python.addedSuppressions(a.suppressions(), b.suppressions())).toMatchObject([{ directive: 'noqa' }])
  expect(b.emptyCatches()).toHaveLength(2)
})

it('recognizes every Python directive in comments', async () => {
  const names = ['type: ignore', 'noqa', 'pylint: disable', 'pragma: no cover',
    'ruff: noqa', 'pyright: ignore', 'cheatchk-ignore']
  const file = await parse(names.map(n => '# ' + n).join('\n'))
  expect(file.suppressions().map(s => s.directive)).toEqual(names)
})
