import type { Expectation, ExpectedValue, Finding, Fragment, NeedsReviewItem, ToleranceCall } from '../types.js'
import { some } from './hint.js'
import { content, isEmpty, isWildcard } from './literals.js'
import { isBroader, matchesEverything, pairLocators } from './locators.js'
import { group, type LocatedTest } from './match.js'
import { loosened, numeric } from './tolerances.js'

const MAX_QUOTE = 80
const oneLine = (text: string) =>
  text.replace(/([(\[])\s*\n\s*/g, '$1').replace(/,?\s*\n\s*([)\]])/g, '$1').replace(/\s+/g, ' ').trim()

/** Quotes two texts on one line. Long ones are cut, but not before their first difference. */
function quotes(before: string, after: string) {
  const [a, b] = [oneLine(before), oneLine(after)]
  let common = 0
  while (common < a.length && a[common] === b[common]) common++
  const start = common > MAX_QUOTE / 2 && Math.max(a.length, b.length) > MAX_QUOTE ? common - MAX_QUOTE / 4 : 0
  return [a, b].map(text => {
    const end = start + MAX_QUOTE
    return '`' + (start ? '...' : '') + text.slice(start, end) + (text.length > end ? '...' : '') + '`'
  }) as [string, string]
}

/** Removes the items that both sides have, counting duplicates and ignoring order. */
function cancel<T>(before: readonly T[], after: readonly T[], key: (value: T) => string) {
  const left = group(before, key)
  const added = after.filter(item => !left.get(key(item))?.pop())
  const rest = new Set([...left.values()].flat())
  return { removed: before.filter(item => rest.has(item)), added }
}

/** Pairs items with the same key in source order. */
function pairUp<T>(before: readonly T[], after: readonly T[], key: (value: T) => string) {
  const left = group(before, key)
  return after.flatMap((item): [T, T][] => {
    const previous = left.get(key(item))?.shift()
    return previous ? [[previous, item]] : []
  })
}

type Change = Omit<NeedsReviewItem, 'path' | 'line'> & { at: Fragment }

function toleranceChange(before: readonly ToleranceCall[], after: readonly ToleranceCall[], name: string): Change | undefined {
  const { removed, added } = cancel(before, after, call =>
    JSON.stringify([call.key, call.tolerances.map(t => [t.name, numeric(t.value)])]))
  const sameCall = pairUp(removed, added, call => call.key)
  const paired = new Set(sameCall.flat())
  const open = (calls: ToleranceCall[]) => calls.filter(call => !paired.has(call))
  // The compared value may have changed too.
  const sameFunction = open(removed).length === open(added).length
    ? pairUp(open(removed), open(added), call => call.name) : []
  for (const [old, current] of [...sameCall, ...sameFunction]) {
    const changes = loosened(old, current)
    if (!changes.length) continue
    const [from, to] = quotes(old.text, current.text)
    return { kind: 'TOLERANCE_CHANGED', at: current,
      message: `Tolerance loosened in ${name} from ${from} to ${to}`,
      reviewHint: `Tolerance changed: ${changes.map(c => `${c.name} from ${c.from} to ${c.to}`).join(', ')}. ` +
        'Confirm the check would still catch a wrong result.' }
  }
}

function locatorChange(previous: LocatedTest, current: LocatedTest): Change | undefined {
  const { removed, added } = cancel(previous.checks!.locators, current.checks!.locators, l => l.key)
  const broader = pairLocators(removed, added).filter(([before, after]) => isBroader(before, after))
  const [before, after] = broader.find(pair => matchesEverything(pair[1])) ?? broader[0] ?? []
  if (!before || !after) return
  const [from, to] = quotes(before.text, after.text)
  return { kind: 'LOCATOR_CHANGED', at: after,
    message: `Locator broadened in ${current.test.fullName} from ${from} to ${to}`,
    reviewHint: (matchesEverything(after) ? `${to} can match the whole page. ` : '') +
      `Confirm the test still targets the element that ${from} selected.` }
}

const pathKey = (value: ExpectedValue) => JSON.stringify(value.path)
const show = (path: readonly string[]) => path.join('.').replaceAll('.[', '[')
const isIndex = (part: string) => /^\[\d+\]$/.test(part)
const isLength = ({ path }: ExpectedValue) => path.at(-1) === '[length]'
const startsWith = (path: readonly string[], prefix: readonly string[]) => prefix.every((part, i) => path[i] === part)

/** The outermost keys and indexes that `after` no longer has. */
function lostPaths(before: Expectation, after: Expectation) {
  const lost = new Map<string, readonly string[]>()
  for (const value of before.values) {
    if (isLength(value) || !value.path.length) continue
    // Something that cannot be taken apart now stands for this value.
    if (after.values.some(v => v.value !== '{}' && !isLength(v) && startsWith(value.path, v.path)
      || isSpread(v.path.at(-1) ?? '') && !before.values.some(old => pathKey(old) === pathKey(v)))) continue
    const depth = value.path.findIndex((_, i) => !after.values.some(v => startsWith(v.path, value.path.slice(0, i + 1))))
    if (depth < 0) continue
    const path = value.path.slice(0, depth + 1)
    lost.set(show(path), path)
  }
  return [...lost.values()]
}

/** Whether `after` keeps some of the values in `before`, loses others, and adds none. */
function narrows(before: Expectation, after: Expectation) {
  const old = new Map(before.values.map(v => [pathKey(v), v.value]))
  return before.negated === after.negated && after.values.every(v => old.has(pathKey(v)))
    && after.values.some(v => !isLength(v) && old.get(pathKey(v)) === v.value)
    && lostPaths(before, after).length > 0
}

const isSpread = (text: string) => /^(?:\.\.\.|\*)/.test(text)
/** Settings of the matcher itself, such as `toHaveText('a', { timeout: 100 })`. */
const isSetting = (path: readonly string[]) => /^argument [2-9]$/.test(path[0]!)
  && /^(?:timeout|intervals?|message|ignoreCase|useInnerText)$/.test(path[1] ?? '')

/** The paths of arrays whose number of elements changed, with both sizes. */
function resized(before: Expectation, after: Expectation) {
  return before.values.filter(isLength).flatMap(old => {
    const now = after.values.find(v => pathKey(v) === pathKey(old))
    return now && now.value !== old.value ? [{ path: old.path.slice(0, -1), from: Number(old.value), to: Number(now.value) }] : []
  })
}

function keyCount({ values }: Expectation, parent: readonly string[]) {
  return new Set(values.filter(v => startsWith(v.path, parent)).map(v => v.path[parent.length])).size
}

/** The keys that were removed, not renamed, from expected objects. */
function lostKeys(before: Expectation, after: Expectation) {
  const arrays = resized(before, after)
  return lostPaths(before, after).filter(path => {
    const parent = path.slice(0, -1)
    // Adding or removing an array element shifts the others, so their keys cannot be compared.
    if (isIndex(path.at(-1)!) || isSetting(path) || arrays.some(a => startsWith(path, a.path))) return false
    const left = after.values.some(v => v.path.length === parent.length) ? 0 : keyCount(after, parent)
    return left < keyCount(before, parent)
  })
}

/** Whether a long text was cut down to a small part of itself, or to almost nothing. */
function isShortened(before: string, after: string) {
  const [old, now] = [content(before)?.trim(), content(after)?.replace(/^\^?(?:\.\*)?|(?:\.\*)?\$?$/g, '').trim()]
  if (!old || !now) return false
  return (old.length >= 20 || /\S\s+\S/.test(old)) && now.length <= old.length / 2 && old.includes(now)
    || old.length >= 20 && now.length <= old.length / 5
}

/** The first way in which `after` checks less than `before`. Replacing one literal with another is not one. */
function weakening(before: Expectation, after: Expectation) {
  const lost = lostKeys(before, after).map(show)
  if (lost.length) return { lost }
  const arrays = resized(before, after)
  const spread = after.values.some(v => isIndex(v.path.at(-1) ?? '') && isSpread(v.value))
  const shrunk = arrays.find(a => a.to < a.from)
  if (shrunk && !spread) return { how: shrunk.to ? 'narrowed' : 'emptied', path: shrunk.path }
  for (const { path, value } of after.values) {
    if (path.at(-1) === '[length]' || arrays.some(a => startsWith(path, a.path))) continue
    const old = before.values.filter(v => startsWith(v.path, path))
    if (!old.some(v => isLength(v) ? v.value !== '0' : !isEmpty(v.value) && !isWildcard(v.value))) continue
    // Array elements may only have been reordered.
    const shape = (p: readonly string[]) => show(p).replace(/\[\d+\]/g, '[]')
    if (before.values.some(v => v.value === value && shape(v.path) === shape(path))) continue
    if (isEmpty(value)) return { how: 'emptied', path }
    if (isWildcard(value)) return { how: 'replaced by a wildcard', path }
    if (old.some(v => v.path.length === path.length && isShortened(v.value, value))) return { how: 'shortened', path }
  }
}

function valueChange(before: Expectation, after: Expectation, name: string): Change | undefined {
  // Without `not`, a smaller expected value checks less. With it, the opposite is often true.
  const found = before.negated || after.negated ? undefined : weakening(before, after)
  if (!found) return
  if ('lost' in found) {
    const { lost } = found
    return { kind: 'EXPECTED_VALUE_CHANGED', at: after,
      message: `Expected value narrowed in ${name}: no longer checks ${some(lost!)}`,
      reviewHint: `Confirm that ${some(lost!)} ${lost!.length === 1 ? 'is' : 'are'} still checked elsewhere or no longer needed.` }
  }
  const { how, path } = found
  const at = (e: Expectation) => e.values.find(v => pathKey(v) === JSON.stringify(path))?.value
  const [old, now] = [at(before), at(after)]
  const leaf = path.length && old !== undefined && now !== undefined
  const [from, to] = leaf ? quotes(old, now) : quotes(before.expectedText, after.expectedText)
  return { kind: 'EXPECTED_VALUE_CHANGED', at: after,
    message: `Expected value ${how} in ${name}: ${path.length ? show(path) + ' ' : ''}from ${from} to ${to}`,
    reviewHint: 'The assertion now checks less. Confirm that what it dropped is still checked elsewhere or no longer needed.' }
}

function expectationChanges(previous: LocatedTest, current: LocatedTest, weakened: readonly Finding[]) {
  const values = (e: Expectation) => JSON.stringify(e.values.map(v => JSON.stringify(v)).sort())
  const name = current.test.fullName
  const exact = cancel(previous.checks!.expectations, current.checks!.expectations, e => JSON.stringify([e.subject, values(e)]))
  const pairs = pairUp(exact.removed, exact.added, e => e.subject)
  const paired = new Set(pairs.flat())
  const open = (all: Expectation[]) => all.filter(e => !paired.has(e))
  // The checked expression changed as well. Only a narrower copy of the same value is clear enough.
  const rest = cancel(open(exact.removed), open(exact.added), values)
  const used = new Set<Expectation>()
  for (const after of rest.added) {
    const before = rest.removed.find(e => !used.has(e) && narrows(e, after))
    if (before) pairs.push([before, after])
    if (before) used.add(before)
  }
  let value: Change | undefined
  let tolerance: Change | undefined
  for (const [before, after] of pairs) {
    const { line, column } = after.range.start
    if (weakened.some(({ after: at }) => at?.range.start.line === line && at.range.start.column === column)) continue
    value ??= valueChange(before, after, name)
    const now = new Map(after.values.map(v => [pathKey(v), v]))
    if (before.equality && !before.negated && before.values.some(v => !v.approximate && now.get(pathKey(v))?.approximate)) {
      const [from, to] = quotes(before.text, after.text)
      tolerance ??= { kind: 'TOLERANCE_CHANGED', at: after, message: `Tolerance added in ${name}: ${from} became ${to}`,
        reviewHint: 'The check was exact and is now approximate. Confirm the value really varies.' }
    }
  }
  return { value, tolerance }
}

/**
 * Weaker tolerances, locators, and expected values in a test that kept its number of assertions.
 * Only edits that make the test accept more are listed. They can be legitimate, so each kind is listed at most once per test and is never a finding.
 */
export function valueChanges(previous: LocatedTest, current: LocatedTest, weakened: readonly Finding[]): NeedsReviewItem[] {
  if (!previous.checks || !current.checks) return []
  // ASSERTS_REMOVED already asks for a full comparison.
  if (current.test.assertions.length < previous.test.assertions.length) return []
  const { value, tolerance } = expectationChanges(previous, current, weakened)
  const changes = [toleranceChange(previous.checks.tolerances, current.checks.tolerances, current.test.fullName) ?? tolerance,
    locatorChange(previous, current), value]
  return changes.flatMap(change => {
    if (!change) return []
    const { at, ...item } = change
    return [{ ...item, path: current.path, line: at.range.start.line }]
  })
}
