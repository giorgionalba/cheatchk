import type { Finding } from '../types.js'
import type { LocatedTest } from './match.js'

export function assertsRemoved(previous: LocatedTest, { path, test }: LocatedTest): Finding[] {
  const before = previous.test.assertions.length
  const after = test.assertions.length
  if (after >= before) return []
  const sharpDrop = before >= 4 && after <= Math.floor(before / 2)
  return [{ rule: 'ASSERTS_REMOVED', severity: after === 0 || sharpDrop ? 'error' : 'warning', path,
    line: test.range.start.line, message: `Assertion count in ${test.fullName} fell from ${before} to ${after}`,
    reviewHint: after === 0
      ? 'Confirm the test can still fail: it has no recognized assertions left.'
      : 'Compare the old and new test and confirm each lost check is obsolete or made elsewhere.',
    before: { path: previous.path, ...previous.test }, after: { path, ...test } }]
}
