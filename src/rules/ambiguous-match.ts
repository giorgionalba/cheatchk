import type { NeedsReviewItem } from '../types.js'
import { some } from './hint.js'
import type { Ambiguity } from './match.js'

export function ambiguousMatch({ source, by, sources, targets }: Ambiguity): NeedsReviewItem {
  const { path, test } = source
  const places = some(targets.map(t => `${t.path}:${t.test.range.start.line}`))
  return { kind: 'AMBIGUOUS_TEST_MATCH', path, line: test.range.start.line,
    message: `Could not match old test: ${test.fullName} (${by === 'similar body' ? by : 'same ' + by}: ${sources} old, ${targets.length} new)`,
    reviewHint: `Compare the old test with ${places} and confirm it was ` +
      `${by === 'name' ? 'kept' : 'moved or renamed'}, not deleted or weakened.` }
}
