import { extname } from 'node:path'
import type { FileDiff, FileSnapshot, Finding, LanguageAdapter, LocalImport, NeedsReviewItem, Suppression, TestBlock } from '../types.js'
import { ambiguousMatch } from './ambiguous-match.js'
import { assertWeakened, tautologies } from './assert-weakened.js'
import { assertsRemoved } from './asserts-removed.js'
import { capPerFile } from './cap.js'
import { configOrCiWeakened, isConfig } from './config-or-ci-weakened.js'
import { emptyCatch } from './empty-catch.js'
import { configIgnores, ignored, isIgnore, newIgnores } from './ignore.js'
import { importsDeletedFile, survivingImports } from './local-imports.js'
import { matchTests, sameSkips, type LocatedTest, type TestDiff } from './match.js'
import { skipAdded } from './skip-added.js'
import { suppressionAdded } from './suppression-added.js'
import { testDeleted } from './test-deleted.js'
import { testsMoved } from './test-moved.js'
import { valueChanges } from './value-changes.js'

async function inspect(path: string, file: FileSnapshot, adapters: readonly LanguageAdapter[]) {
  const content = file.exists && !file.binary ? file.content : ''
  const adapter = adapters.find(a => a.extensions.includes(extname(path).toLowerCase()))
  if (!adapter || !file.exists) {
    const suppressions = isConfig(path) && !path.endsWith('.json') ? configIgnores(content) : []
    return { content, adapter, tests: [], suites: [], imports: [], suppressions, catches: [] }
  }
  const parsed = await adapter.parse({ path, content })
  try {
    const isTestFile = parsed.isTestFile()
    const tests = isTestFile ? parsed.extractTests() : []
    const suites = isTestFile ? parsed.extractSuites() : []
    const locate = <T extends TestBlock>(test: T) => ({ path, language: adapter.id, test })
    return { content, adapter, tests: tests.map(test => ({ ...locate(test), checks: parsed.extractChecks(test) })), suites: suites.map(locate),
      imports: isTestFile ? parsed.localImports() : [],
      suppressions: parsed.suppressions(), catches: parsed.emptyCatches() }
  } finally { parsed.dispose() }
}

export interface RuleResults {
  findings: Finding[]
  needsReview: NeedsReviewItem[]
}

/** `exists` tells whether a path exists in the new version. By default only the diffs are known. */
export async function runRules(
  diffs: readonly FileDiff[],
  adapters: readonly LanguageAdapter[],
  exists = (path: string) => diffs.some(d => d.path === path && d.after.exists),
): Promise<RuleResults> {
  const findings: Finding[] = []
  const files: TestDiff[] = []
  const suites: (TestDiff & { opaque: LocatedTest[] })[] = []
  const decreased = new Set<string>()
  const orphaned = new Set<string>()
  const imports = new Map<string, readonly LocalImport[]>()
  const deletedPaths = new Set(diffs.filter(d => d.status === 'D').map(d => d.path))
  const original = new Map<string, readonly Suppression[]>()
  const retained = new Map<string, readonly Suppression[]>()
  for (const diff of diffs) {
    if (diff.status === 'U' || diff.before.binary || diff.after.binary) continue
    const { path } = diff
    const oldPath = 'oldPath' in diff ? diff.oldPath : path
    const before = await inspect(oldPath, diff.before, adapters)
    const after = await inspect(path, diff.after, adapters)
    if ((diff.status === 'M' || diff.status === 'D') && after.tests.length < before.tests.length) decreased.add(path)
    if (importsDeletedFile(oldPath, before.imports, deletedPaths)) orphaned.add(oldPath)
    imports.set(oldPath, before.imports)
    files.push({ before: before.tests, after: after.tests, copy: diff.status === 'C' })
    suites.push({ before: before.suites, after: after.suites, copy: diff.status === 'C',
      opaque: after.suites.filter(s => s.test.opaque) })
    original.set(oldPath, before.suppressions)
    const additions = after.adapter
      ? after.adapter.addedSuppressions(before.suppressions, after.suppressions)
      : newIgnores(before.suppressions, after.suppressions)
    const newLines = new Set(additions.filter(isIgnore).map(s => s.range.start.line))
    retained.set(path, after.suppressions.filter(s => !newLines.has(s.range.start.line)))
    for (const s of additions) {
      const finding = suppressionAdded(path, s)
      if (isIgnore(s) || !ignored(finding, retained.get(path)!)) findings.push(finding)
    }
    findings.push(...emptyCatch(path, before.catches, after.catches),
      ...configOrCiWeakened(oldPath, path, before.content, after.content))
  }
  const { pairs, deleted, ambiguous } = matchTests(files, { similar: true })
  for (const test of deleted) {
    findings.push(testDeleted(test, {
      countDecreased: decreased.has(test.path), importedModuleDeleted: orphaned.has(test.path),
      survivingModules: survivingImports(test.path, imports.get(test.path) ?? [], exists),
    }))
  }
  const gone = new Set(diffs.flatMap(d => d.status === 'R' ? [d.oldPath] : d.status === 'D' ? [d.path] : []))
  findings.push(...testsMoved(pairs, gone))
  const changed = new Map<string, NeedsReviewItem>()
  for (const file of files) {
    const old = sameSkips(file.before, pairs)
    for (const test of file.after) {
      const previous = pairs.get(test)
      findings.push(...skipAdded(test, previous ?? old(test)))
      if (!previous) continue
      const weakened = assertWeakened(previous, test)
      findings.push(...assertsRemoved(previous, test), ...weakened, ...tautologies(previous, test))
      // The original of a copied test still exists, so an edited copy loses nothing.
      if (file.copy) continue
      for (const item of valueChanges(previous, test, weakened)) {
        // Tests that share a helper all see the same edit in it.
        const key = JSON.stringify([item.kind, item.path, item.line])
        if (!changed.has(key)) changed.set(key, item)
      }
    }
  }
  // A visible test already reports the skips it inherits.
  const suitePairs = matchTests(suites, { similar: false }).pairs
  for (const file of suites) {
    const old = sameSkips(file.before, suitePairs)
    for (const suite of file.opaque) findings.push(...skipAdded(suite, suitePairs.get(suite) ?? old(suite)))
  }
  return {
    findings: findings.filter(f => f.rule === 'SUPPRESSION_ADDED'
      || !ignored(f, (f.after ? retained : original).get(f.path) ?? [])),
    needsReview: capPerFile([...ambiguous.map(ambiguousMatch), ...changed.values()]),
  }
}
