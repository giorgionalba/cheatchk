import type { TestBlock, TestChecks } from '../types.js'

export interface LocatedTest {
  path: string
  language: string
  test: TestBlock
  /** Absent for suites. */
  checks?: TestChecks
}

export interface TestDiff {
  before: LocatedTest[]
  after: LocatedTest[]
  copy: boolean
}

/** An old test that several candidates could account for, so it was neither paired nor reported. */
export interface Ambiguity {
  source: LocatedTest
  by: 'name' | 'body' | 'similar body'
  /** How many old tests share the name or body, or compete for one of the similar candidates. */
  sources: number
  targets: readonly LocatedTest[]
}

export function group<T>(values: readonly T[], key: (value: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of values) {
    const id = key(item)
    const bucket = groups.get(id)
    if (bucket) bucket.push(item)
    else groups.set(id, [item])
  }
  return groups
}

const name = ({ language, test }: LocatedTest) =>
  JSON.stringify([language, test.fullName, test.parameters?.caseKey])
const body = ({ language, test }: LocatedTest) =>
  JSON.stringify([language, test.bodyFingerprint])
const identity = (located: LocatedTest) =>
  JSON.stringify([name(located), located.test.bodyFingerprint ?? located.test.text])

const MIN_SIMILARITY = 0.7
/** Below this many distinct tokens, punctuation alone makes unrelated tests look alike. */
const MIN_DISTINCT_TOKENS = 15

type Body = Pick<TestBlock, 'bodyFingerprint'>
const distinctTokens = ({ bodyFingerprint }: Body) =>
  new Set<string>(bodyFingerprint ? JSON.parse(bodyFingerprint) : [])

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  const [small, large] = a.size < b.size ? [a, b] : [b, a]
  // The size ratio is an upper bound, so most pairs need no comparison.
  if (small.size < MIN_DISTINCT_TOKENS || small.size / large.size < MIN_SIMILARITY) return 0
  let shared = 0
  for (const token of small) if (large.has(token)) shared++
  return shared / (a.size + b.size - shared)
}

/**
 * Jaccard index of the distinct normalized body tokens: |A ∩ B| / |A ∪ B|. Order and repetition
 * do not count. It is 0 when a body is too small, or when the sizes alone rule out a match.
 */
export const similarity = (a: Body, b: Body) => jaccard(distinctTokens(a), distinctTokens(b))

/**
 * Pairs tests that are each other's single best candidate. Going from the highest score down,
 * a tie blocks every test in it, so a weaker match cannot take a contested candidate.
 */
function matchSimilar(before: readonly LocatedTest[], after: readonly LocatedTest[]) {
  const prepare = (tests: readonly LocatedTest[]) => tests.map(located => ({ located, tokens: distinctTokens(located.test) }))
  const targets = prepare(after)
  const candidates = prepare(before).flatMap(({ located: source, tokens }) => targets
    .filter(target => target.located.language === source.language)
    .map(target => ({ source, target: target.located, score: jaccard(tokens, target.tokens) }))
    .filter(({ score }) => score >= MIN_SIMILARITY))
  const pairs = new Map<LocatedTest, LocatedTest>()
  const settled = new Set<LocatedTest>()
  const blocked = new Set<LocatedTest>()
  const levels = group(candidates.sort((a, b) => b.score - a.score), c => String(c.score))
  for (const level of levels.values()) {
    const open = level.filter(c => !settled.has(c.source) && !settled.has(c.target))
    const uses = new Map<LocatedTest, number>()
    for (const test of open.flatMap(c => [c.source, c.target])) uses.set(test, (uses.get(test) ?? 0) + 1)
    for (const { source, target } of open) {
      const contested = [source, target].some(test => blocked.has(test) || uses.get(test)! > 1)
      if (!contested) pairs.set(target, source)
      for (const test of [source, target]) (contested ? blocked : settled).add(test)
    }
  }
  const bySource = new Map<LocatedTest, LocatedTest[]>()
  const rivals = new Map<LocatedTest, number>()
  for (const { source, target } of candidates) {
    if (settled.has(source) || settled.has(target)) continue
    bySource.set(source, bySource.get(source) ?? []).get(source)!.push(target)
    rivals.set(target, (rivals.get(target) ?? 0) + 1)
  }
  const ambiguous = [...bySource].map(([source, targets]): Ambiguity => ({ source, by: 'similar body', targets,
    sources: targets.reduce((most, target) => Math.max(most, rivals.get(target)!), 1) }))
  return { pairs, ambiguous }
}

/**
 * Finds an old test with the same name and skip state. Tests sharing a name are never
 * paired by name, so without this an old skip on one of them would look new.
 * An old test that is already paired accounts for that test only.
 */
export function sameSkips(before: readonly LocatedTest[], pairs: ReadonlyMap<LocatedTest, LocatedTest>) {
  const paired = new Set(pairs.values())
  const key = ({ test }: LocatedTest) =>
    JSON.stringify([test.fullName, test.modifiers, test.skipConditions?.map(c => c.normalized)])
  const remaining = group(before.filter(test => !paired.has(test)), key)
  return (test: LocatedTest) => remaining.get(key(test))?.pop()
}

/**
 * Matches by name within a file, then by identical body, then, if `similar`, by similar body.
 * Each step considers only what the previous ones left unmatched.
 */
export function matchTests(files: readonly TestDiff[], { similar }: { similar: boolean }) {
  const pairs = new Map<LocatedTest, LocatedTest>()
  const removed = new Set<LocatedTest>()
  const added = new Set<LocatedTest>()
  const ambiguous = new Map<LocatedTest, Ambiguity>()
  // Among duplicates, an unchanged copy accounts for one old test. This only limits what needs review.
  const unchanged = new Set<LocatedTest>()

  function cancelUnchanged(sources: LocatedTest[], targets: LocatedTest[]) {
    const copies = group(targets.filter(t => !unchanged.has(t)), identity)
    for (const source of sources) {
      const copy = unchanged.has(source) ? undefined : copies.get(identity(source))?.pop()
      if (copy) unchanged.add(source).add(copy)
    }
  }

  function accept(previous: LocatedTest, current: LocatedTest) {
    pairs.set(current, previous)
    removed.delete(previous)
    added.delete(current)
  }

  function pair(left: LocatedTest[], right: LocatedTest[], by: Ambiguity['by']) {
    const key = by === 'name' ? name : body
    const destinations = group(right, key)
    for (const [id, sources] of group(left, key)) {
      const targets = destinations.get(id)
      if (!targets) continue
      if (sources.length !== 1 || targets.length !== 1) {
        cancelUnchanged(sources, targets)
        for (const source of sources) {
          if (!ambiguous.has(source)) ambiguous.set(source, { source, by, sources: sources.length, targets })
        }
        continue
      }
      accept(sources[0]!, targets[0]!)
    }
  }

  for (const file of files) {
    file.before.forEach(t => removed.add(t))
    file.after.forEach(t => added.add(t))
    pair(file.before, file.after, 'name')
    if (file.copy) {
      // Copies have an independent baseline and cannot consume a moved test.
      pair(file.before.filter(t => removed.has(t) && t.test.bodyFingerprint),
        file.after.filter(t => added.has(t) && t.test.bodyFingerprint), 'body')
      file.before.forEach(t => removed.delete(t))
      file.after.forEach(t => added.delete(t))
    }
  }
  pair([...removed].filter(t => t.test.bodyFingerprint), [...added].filter(t => t.test.bodyFingerprint), 'body')
  if (similar) {
    const open = (tests: Iterable<LocatedTest>) => [...tests].filter(t => !unchanged.has(t))
    const matches = matchSimilar(open(removed), open(added))
    for (const [current, previous] of matches.pairs) accept(previous, current)
    for (const item of matches.ambiguous) if (!ambiguous.has(item.source)) ambiguous.set(item.source, item)
  }
  return {
    pairs,
    deleted: [...removed].filter(t => !ambiguous.has(t)),
    ambiguous: [...ambiguous.values()].filter(({ source }) => removed.has(source) && !unchanged.has(source)),
  }
}
