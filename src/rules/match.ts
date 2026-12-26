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

export function matchTests(files: TestDiff[]) {
  const pairs = new Map<LocatedTest, LocatedTest>()
  const removed = new Set<LocatedTest>()
  const added = new Set<LocatedTest>()
  const ambiguous = new Set<LocatedTest>()

  function pair(left: LocatedTest[], right: LocatedTest[], key: typeof name) {
    const destinations = group(right, key)
    for (const [id, sources] of group(left, key)) {
      const targets = destinations.get(id)
      if (!targets) continue
      if (sources.length !== 1 || targets.length !== 1) {
        for (const item of sources) ambiguous.add(item)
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
    pair(file.before, file.after, name)
    if (file.copy) {
      // Copies have an independent baseline and cannot consume a moved test.
      pair(file.before.filter(t => removed.has(t) && t.test.bodyFingerprint),
        file.after.filter(t => added.has(t) && t.test.bodyFingerprint), body)
      file.before.forEach(t => removed.delete(t))
      file.after.forEach(t => added.delete(t))
    }
  }
  pair([...removed].filter(t => t.test.bodyFingerprint), [...added].filter(t => t.test.bodyFingerprint), body)
  return { pairs, deleted: [...removed].filter(t => !ambiguous.has(t)) }
}
