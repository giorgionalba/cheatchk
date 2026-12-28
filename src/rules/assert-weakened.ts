import type { Assertion, Finding } from '../types.js'
import { group, type LocatedTest } from './match.js'

const subject = (a: Assertion) => JSON.stringify([a.actual?.normalized, a.negated, a.strength?.family])
const signature = (a: Assertion) => JSON.stringify([a.matcher, a.expected.map(e => e.normalized)])

function weaker(before: Assertion, after: Assertion) {
  if (!before.strength || !after.strength || before.strength.rank <= after.strength.rank) return false
  if (after.strength.family === 'throws') return true
  if (after.strength.family !== 'equality' || after.negated) return false
  const value = before.expected[0]?.normalized
  if (!value || /^(undefined|void 0)$/.test(value)) return false
  if (after.kind === 'truthy') {
    return !/^(?:[+-]?\s*0+(?:\.0+)?n?|false|False|None|null|NaN|""|''|``|\[\]|\{\})$/.test(value)
  }
  if (after.matcher === 'toBeDefined') return true
  return ['toEqual', 'toMatchObject'].includes(after.matcher)
    && value === after.expected[0]?.normalized
}

export function assertWeakened(previous: LocatedTest, { path, test }: LocatedTest): Finding[] {
  const findings: Finding[] = []
  const old = group(previous.test.assertions, subject)
  for (const [key, current] of group(test.assertions, subject)) {
    const candidates = old.get(key)
    if (!candidates || !current[0]?.actual?.normalized) continue
    // Cancel exact matches first, including duplicates, irrespective of order.
    const remaining = group(candidates, signature)
    const unmatched = current.filter(a => !remaining.get(signature(a))?.pop())
    const left = [...remaining.values()].flat()
    if (left.length !== 1 || unmatched.length !== 1) continue
    const before = left[0]!
    const after = unmatched[0]!
    if (!weaker(before, after)) continue
    findings.push({ rule: 'ASSERT_WEAKENED', severity: 'warning', path, line: after.range.start.line,
      message: `Replaced ${before.matcher} with the weaker ${after.matcher} in ${test.fullName}`,
      reviewHint: `Check whether the original ${before.matcher} assertion still holds. If it does, restore it.`,
      before: { path: previous.path, ...before }, after: { path, ...after } })
  }
  return findings
}
