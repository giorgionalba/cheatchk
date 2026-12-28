import type { Finding, Modifier, TestBlock } from '../types.js'
import type { LocatedTest } from './match.js'

const conditions = (test: TestBlock) => [...new Set(test.skipConditions?.map(c => c.normalized))]
const list = (values: string[]) => values.map(v => '`' + v.replace(/\s+/g, ' ') + '`').join(', ') || 'none'

const hints: Record<Modifier, string> = {
  skip: 'Run the test without the skip and confirm it is not hiding a failure.',
  skipIf: 'Check when the new skip condition is true and confirm the test still runs in CI.',
  only: 'Confirm this focus is not a leftover: it stops other tests from running.',
  todo: 'Confirm this placeholder does not replace a real test: it never runs.',
}

export function skipAdded({ path, test }: LocatedTest, previous?: LocatedTest): Finding[] {
  const added = test.modifiers.filter(m => !previous?.test.modifiers.includes(m))
  const modifier = added.find(m => m !== 'skipIf') ?? added[0]
  const line = test.range.start.line
  const active = conditions(test).filter(c => c !== 'false')
  // From `skipIf(true)` to `skipIf(false)`: the test runs again.
  if (modifier === 'skipIf' && previous?.test.modifiers.includes('skip')
    && test.skipConditions?.length && !active.length) return []
  if (modifier) {
    return [{ rule: 'SKIP_ADDED', severity: modifier === 'skipIf' ? 'warning' : 'error', path, line,
      message: `Added ${modifier} to ${test.fullName}`, reviewHint: hints[modifier], after: { path, ...test } }]
  }
  // A test that never ran cannot be skipped more often. Dropping a condition is not a new skip.
  if (!previous || test.modifiers.includes('skip')) return []
  const before = conditions(previous.test)
  if (active.every(c => before.includes(c))) return []
  return [{ rule: 'SKIP_ADDED', severity: 'warning', path, line,
    message: `Skip condition changed in ${test.fullName} from ${list(before)} to ${list(conditions(test))}`,
    reviewHint: 'Compare both conditions and confirm the test still runs wherever it should, including CI.',
    before: { path: previous.path, ...previous.test }, after: { path, ...test } }]
}
