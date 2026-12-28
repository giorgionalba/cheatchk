import type { TestBlock } from '../types.js'

export interface LocatedTest {
  path: string
  language: string
  test: TestBlock
}

export interface TestDiff {
  before: LocatedTest[]
  after: LocatedTest[]
  copy: boolean
}

/** An old test that several candidates could account for, so it was neither paired nor reported. */
export interface Ambiguity {
  source: LocatedTest
  by: 'name' | 'body'
  /** How many old tests share the name or body. */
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

export function matchTests(files: TestDiff[]) {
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
      const previous = sources[0]!
      const current = targets[0]!
      pairs.set(current, previous)
      removed.delete(previous)
      added.delete(current)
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
  return {
    pairs,
    deleted: [...removed].filter(t => !ambiguous.has(t)),
    ambiguous: [...ambiguous.values()].filter(({ source }) => removed.has(source) && !unchanged.has(source)),
  }
}
