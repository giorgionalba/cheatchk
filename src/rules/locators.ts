import type { Locator, LocatorStep } from '../types.js'
import { content, isWildcard } from './literals.js'

/** Counts of IDs, then classes, attributes, and pseudo-classes, then tags, then strict combinators. */
type Specificity = readonly [number, number, number, number]
const NONE: Specificity = [0, 0, 0, 0]
const compare = (a: Specificity, b: Specificity) => a.map((n, i) => n - b[i]!).find(n => n) ?? 0
const add = (a: Specificity, b: Specificity) => a.map((n, i) => n + b[i]!) as unknown as Specificity

const testAttribute = /\[\s*data-(?:test[\w-]*|cy|qa)\s*=/
const idAttribute = /^\[\s*(?:id|data-(?:test[\w-]*|cy|qa))\s*=/
/** Playwright engines that select like `getByText` and `getByRole`. */
const semanticEngine = /^(?:text|role|data-test(?:-?id)?|id)=/
const xpath = /^(?:xpath=|\/\/|\.\.|\()/

/** CSS specificity. `body`, `html`, `:root`, and `*` select everything, so they count for nothing. */
function specificity(selector: string): Specificity {
  const attributes = selector.match(/\[[^\]]*\]/g) ?? []
  const rest = selector.replace(/\[[^\]]*\]/g, '').replace(/"[^"]*"|'[^']*'/g, '')
    .replace(/(:nth[\w-]*)\([^)]*\)/g, '$1').replace(/>>/g, ' ')
  const count = (pattern: RegExp) => rest.match(pattern)?.length ?? 0
  const ids = attributes.filter(a => idAttribute.test(a)).length
  return [
    ids + count(/#[\w-]+/g),
    attributes.length - ids + count(/\.[\w-]+/g) + count(/(?<!:):(?!(?:root|scope|not|is|where|has)\b)[\w-]+/g),
    count(/(?<![\w#.:-])(?!(?:body|html)(?![\w-]))[a-z][\w-]*/gi),
    count(/[>+~]/g),
  ]
}

function alternatives(selector: string) {
  const parts = selector.match(/(?:\[[^\]]*\]|\([^)]*\)|"[^"]*"|'[^']*'|[^,])+/g) ?? []
  return parts.map(part => part.trim().replace(/\s+/g, ' '))
}

/** IDs and test IDs, which normally select a single element. */
const anchors = (selector: string) => [...selector.replace(/\[[^\]]*\]/g, a => idAttribute.test(a) ? a : '')
  .matchAll(/#([\w-]+)|=\s*["']?([^"'\]]+)/g)].map(match => (match[1] ?? match[2])!)
/** Names of classes and attributes. */
const qualifiers = (selector: string) => selector.match(/\[[^\]]*\]|\.[\w-]+/g) ?? []

const constraint = new Set(['name', 'exact', 'level', 'checked', 'pressed', 'selected', 'expanded', 'current', 'busy',
  'disabled', 'description', 'value', 'selector', 'has', 'hasnot', 'hastext', 'hasnottext', 'visible'])
const plain = (name: string) => name.replaceAll('_', '').toLowerCase()

/** How much the options of a step narrow it. Some of them widen it instead. */
function optionWeight({ options }: LocatorStep) {
  return options.reduce((sum, { name, value }) => {
    const key = plain(name)
    if (key === 'exact' && /^false$/i.test(value)) return sum - 1
    if (/^(?:hidden|includehidden)$/.test(key)) return sum - (/^true$/i.test(value) ? 1 : 0)
    return sum + (constraint.has(key) && !isWildcard(value) ? 1 : 0)
  }, 0)
}

function profile({ steps }: Locator) {
  const families: string[] = []
  const generic: string[] = []
  const opaque: string[] = []
  const unique: string[] = []
  let css = NONE
  let options = 0
  let refinements = 0
  for (const step of steps) {
    const family = /by([a-z]+)$/.exec(plain(step.name))?.[1]
    const target = step.args[0] ?? ''
    // Substitutions in template strings and f-strings stand for some name.
    const text = content(target)?.trim().replace(/\$?\{[^{}]*\}/g, 'x').replace(/^css=/, '')
    if (/^(?:first|last|nth|filter)$/.test(step.name)) {
      refinements += step.name === 'filter' ? (step.options.length ? optionWeight(step) : 1) : 1
    } else if (family) {
      if (isWildcard(target)) continue
      families.push(family)
      options += optionWeight(step)
      if (family === 'testid') unique.push(text ?? target)
    } else {
      // `locator(a, { hasText })` is the same as `locator(a).filter({ hasText })`.
      refinements += optionWeight(step)
      if (text === undefined || xpath.test(text)) {
        if (!/^(?:xpath=)?\/\/(?:\*|html|body)$/.test(text ?? '')) opaque.push(target)
      } else if (semanticEngine.test(text)) families.push(text.split('=')[0]!)
      else {
        const [first = NONE, ...others] = alternatives(text).map(specificity)
        const least = others.reduce((a, b) => compare(b, a) < 0 ? b : a, first)
        if (!compare(least, NONE)) continue
        generic.push(text)
        unique.push(...anchors(text))
        css = add(css, least)
      }
    }
  }
  return { families, generic, opaque, unique, css, options, refinements,
    everything: !families.length && !generic.length && !opaque.length && refinements <= 0 }
}

/** Whether the locator can match the whole page. */
export const matchesEverything = (locator: Locator) => profile(locator).everything

/** Whether `after` is less specific than `before`. Renames and edits that cannot be compared are not. */
export function isBroader(before: Locator, after: Locator) {
  const [old, now] = [profile(before), profile(after)]
  if (old.everything || now.everything) return now.everything && !old.everything
  const steps = (p: typeof old) => p.generic.length + p.opaque.length
  if (now.families.length < old.families.length && steps(now) > steps(old)) {
    // `[data-testid=a]` is `getByTestId('a')` spelled out.
    return !(old.families.includes('testid') && now.generic.some(s => testAttribute.test(s)))
  }
  if (now.families.length > old.families.length) return false
  const [was, is] = [old.generic.flatMap(alternatives), now.generic.flatMap(alternatives)]
  if (old.generic.length === now.generic.length && is.length > was.length && was.every(s => is.includes(s))) return true
  // A different ID or test ID selects something else, not something wider.
  if (now.unique.some(id => !old.unique.includes(id))) return false
  const sameOpaque = JSON.stringify(old.opaque) === JSON.stringify(now.opaque)
  // An unknown selector could hold anything that seems to be missing.
  if (!sameOpaque && now.opaque.length >= old.opaque.length) return false
  let css = compare(now.css, old.css)
  if (css < 0 && now.css[0] === old.css[0] && now.css[1] === old.css[1]) {
    // Fewer tags mean little when the classes were replaced.
    const names = old.generic.flatMap(qualifiers)
    if (!now.generic.flatMap(qualifiers).every(name => names.includes(name))) css = 0
  }
  // `{ name }` only makes sense for a role, so another kind of query does not lose it.
  const kept = now.families.every(family => old.families.includes(family))
  const changes = [css, now.families.length - old.families.length, now.opaque.length - old.opaque.length,
    now.refinements - old.refinements, kept ? now.options - old.options : 0]
  return changes.some(n => n < 0) && !changes.some(n => n > 0)
}

const words = ({ steps }: Locator) => new Set(steps.flatMap(s => [...s.args, ...s.options.map(o => o.value)])
  .flatMap(text => text.replace(/data-test[\w-]*/g, '').match(/[\p{L}\p{N}]{2,}/gu) ?? []).map(word => word.toLowerCase()))

/**
 * Pairs each new locator with the removed one that shares the most words. The rest are paired
 * in source order, but only if their number did not change, or if the new one matches everything.
 */
export function pairLocators(removed: readonly Locator[], added: readonly Locator[]) {
  const open = new Set(removed)
  const pairs = new Map<Locator, Locator>()
  const vocabulary = new Map(removed.map(locator => [locator, words(locator)]))
  for (const locator of added) {
    const own = words(locator)
    let best: Locator | undefined
    let most = 0
    for (const candidate of open) {
      const shared = [...own].filter(word => vocabulary.get(candidate)!.has(word)).length
      if (shared > most) [best, most] = [candidate, shared]
    }
    if (best) pairs.set(locator, best)
    if (best) open.delete(best)
  }
  const rest = added.filter(locator => !pairs.has(locator))
  const left = [...open]
  rest.forEach((locator, i) => {
    const match = left.length === rest.length ? left[i]
      : matchesEverything(locator) ? left[Math.min(i, left.length - 1)] : undefined
    if (match) pairs.set(locator, match)
  })
  return added.flatMap((locator): [Locator, Locator][] => pairs.has(locator) ? [[pairs.get(locator)!, locator]] : [])
}
