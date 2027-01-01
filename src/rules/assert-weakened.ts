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

const literal = /^(?:true|false|null|undefined|True|False|None|-?\d[\d_.]*n?|"[^"\\]*"|'[^'\\]*'|`[^`\\$]*`)$/
/** A name, property, or index. A call can return something else each time, so it never qualifies. */
const reference = /^[A-Za-z_$][\w$]*(?:\??\.[\w$]+|\[(?:\d+|[\w$]+|"[^"]*"|'[^']*')\])*$/
const falsy = /^(?:false|False|null|None|undefined|0|""|''|``)$/
const sameValue = /^(?:toBe|toEqual|toStrictEqual|equal|strictEqual|deepEqual|deepStrictEqual|==|is|assert(?:Equal|Is|ListEqual|DictEqual))$/

/** Whether an assertion holds whatever the code under test does. */
function tautology({ matcher, actual, expected, negated, text }: Assertion) {
  const value = actual?.normalized
  if (!value) return false
  if (sameValue.test(matcher)) {
    return !negated && value === expected[0]?.normalized && (literal.test(value) || reference.test(value))
  }
  if (!literal.test(value)) return false
  if (/^(?:toBeFalsy|assertFalse|isFalse)$/.test(matcher)) return !text.includes('.not.') && falsy.test(value)
  if (matcher === 'assert' && text.startsWith('assert not ')) return falsy.test(value)
  return !negated && /^(?:toBeTruthy|ok|assert|assertTrue|isTrue)$/.test(matcher) && !falsy.test(value)
}

/** New tautologies in a test that lost as many real assertions. */
export function tautologies(previous: LocatedTest, { path, test }: LocatedTest): Finding[] {
  const key = (a: Assertion) => JSON.stringify([subject(a), signature(a)])
  const old = group(previous.test.assertions, key)
  // Assertions present in both versions cancel out, so only the edit is left.
  const added = test.assertions.filter(a => !old.get(key(a))?.pop())
  const lost = [...old.values()].flat().filter(a => !tautology(a))
  return added.filter(tautology).slice(0, lost.length).map((after, i) => ({
    rule: 'ASSERT_WEAKENED', severity: 'warning', path, line: after.range.start.line,
    message: `Replaced an assertion with a tautology in ${test.fullName}`,
    reviewHint: 'The new assertion passes whatever the code does. Restore a check of the tested behavior.',
    before: { path: previous.path, ...lost[i]! }, after: { path, ...after },
  }))
}
