import type { Finding } from '../types.js'
import type { LocatedTest } from './match.js'

export function skipAdded({ path, test }: LocatedTest, previous?: LocatedTest): Finding[] {
  const added = test.modifiers.filter(m => !previous?.test.modifiers.includes(m))
  const modifier = added.find(m => m !== 'skipIf') ?? added[0]
  if (!modifier) return []
  return [{ rule: 'SKIP_ADDED', severity: modifier === 'skipIf' ? 'warning' : 'error', path, line: test.range.start.line,
    message: `Added ${modifier} to ${test.fullName}`, after: { path, ...test } }]
}
