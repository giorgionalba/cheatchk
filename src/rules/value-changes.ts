import type { Expectation, ExpectedValue, Finding, Fragment, NeedsReviewItem, TestBlock, ToleranceCall } from '../types.js'
import { some } from './hint.js'
import { group, type LocatedTest } from './match.js'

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

const toleranceNames = (call: ToleranceCall) => call.tolerances.map(t => t.name)
/** Jest and Vitest document this default, so spelling it out changes nothing. */
const toleranceText = (call: ToleranceCall, name: string) =>
  call.tolerances.find(t => t.name === name)?.value ?? (name === 'numDigits' ? '2' : 'default')
const numeric = (text: string) => {
  const value = Number(text.replaceAll('_', ''))
  return Number.isNaN(value) ? text : String(value)
}
function changedTolerances(before: ToleranceCall, after: ToleranceCall) {
  return [...new Set([...toleranceNames(before), ...toleranceNames(after)])]
    .map(name => [name, toleranceText(before, name), toleranceText(after, name)] as const)
    .filter(([, old, current]) => numeric(old) !== numeric(current))
}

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
    const changes = changedTolerances(old, current)
    if (!changes.length) continue
    const [from, to] = quotes(old.text, current.text)
    return { kind: 'TOLERANCE_CHANGED', at: current,
      message: `Tolerance changed in ${name} from ${from} to ${to}`,
      reviewHint: `Tolerance changed: ${changes.map(([label, a, b]) => `${label} from ${a} to ${b}`).join(', ')}. ` +
        'Confirm the check would still catch a wrong result.' }
  }
}

function locatorChange(previous: LocatedTest, current: LocatedTest): Change | undefined {
  const { removed, added } = cancel(previous.checks!.locators, current.checks!.locators, l => l.key)
  const index = Math.max(added.findIndex(l => l.broad), 0)
  const after = added[index]
  const before = removed[Math.min(index, removed.length - 1)]
  if (!before || !after) return
  const [from, to] = quotes(before.text, after.text)
  return { kind: 'LOCATOR_CHANGED', at: after,
    message: `Locator changed in ${current.test.fullName} from ${from} to ${to}`,
    reviewHint: (after.broad ? `${to} can match the whole page. ` : '') +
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
      || v.path.at(-1)?.startsWith('...'))) continue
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
  return after.values.every(v => old.has(pathKey(v)))
    && after.values.some(v => !isLength(v) && old.get(pathKey(v)) === v.value)
    && lostPaths(before, after).length > 0
}

/** Names assigned in a test body. */
function locals({ bodyFingerprint }: TestBlock) {
  const tokens: string[] = bodyFingerprint ? JSON.parse(bodyFingerprint) : []
  return new Set(tokens.filter((_, i) => tokens[i + 1] === '='))
}

function renames(previous: TestBlock, current: TestBlock) {
  const [old, now] = [locals(previous), locals(current)]
  const split = (value: string) => /^([A-Za-z_$][\w$]*)(.*)$/s.exec(value)
  return (before: string, after: string) => {
    const [a, b] = [split(before), split(after)]
    return !!a && !!b && a[2] === b[2] && old.has(a[1]!) && now.has(b[1]!) && !now.has(a[1]!) && !old.has(b[1]!)
  }
}

function valueChange(before: Expectation, after: Expectation, changed: readonly ExpectedValue[], name: string): Change {
  // Removing an array element shifts the others, so its index says little.
  const lost = lostPaths(before, after).filter(path => !isIndex(path.at(-1)!)).map(show)
  if (lost.length) {
    return { kind: 'EXPECTED_VALUE_CHANGED', at: after,
      message: `Expected value narrowed in ${name}: no longer checks ${some(lost)}`,
      reviewHint: `Confirm that ${some(lost)} ${lost.length === 1 ? 'is' : 'are'} still checked elsewhere or no longer needed.` }
  }
  const sameShape = before.values.length === after.values.length
  const leaf = sameShape ? changed.find(v => v.path.length) : undefined
  const target = leaf && after.values.find(v => pathKey(v) === pathKey(leaf))
  const [from, to] = target ? quotes(leaf.value, target.value) : quotes(before.expectedText, after.expectedText)
  return { kind: 'EXPECTED_VALUE_CHANGED', at: after,
    message: `Expected value changed in ${name}: ${target ? show(leaf.path) + ' ' : ''}from ${from} to ${to}`,
    reviewHint: 'Confirm the behavior was meant to change, and that the expectation was not edited to match a bug.' }
}

function expectationChanges(previous: LocatedTest, current: LocatedTest, weakened: readonly Finding[]) {
  const renamed = renames(previous.test, current.test)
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
    const now = new Map(after.values.map(v => [pathKey(v), v]))
    const changed = before.values.filter(v => {
      const match = now.get(pathKey(v))
      return !match || (match.value !== v.value && !renamed(v.value, match.value))
    })
    // Keys that were only added make the check stricter.
    if (changed.length) value ??= valueChange(before, after, changed, name)
    else if (before.values.some(v => !v.approximate && now.get(pathKey(v))!.approximate)) {
      const [from, to] = quotes(before.text, after.text)
      tolerance ??= { kind: 'TOLERANCE_CHANGED', at: after, message: `Tolerance added in ${name}: ${from} became ${to}`,
        reviewHint: 'The check was exact and is now approximate. Confirm the value really varies.' }
    }
  }
  return { value, tolerance }
}

/**
 * Edited tolerances, locators, and expected values in a test that kept its number of assertions.
 * These are often legitimate, so each kind is listed at most once per test and is never a finding.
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
