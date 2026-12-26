import { extname } from 'node:path'
import type { FileDiff, FileSnapshot, Finding, LanguageAdapter, Suppression, TestBlock } from '../types.js'
import { assertWeakened } from './assert-weakened.js'
import { assertsRemoved } from './asserts-removed.js'
import { configOrCiWeakened, isConfig } from './config-or-ci-weakened.js'
import { emptyCatch } from './empty-catch.js'
import { configIgnores, ignored, isIgnore, newIgnores } from './ignore.js'
import { importsDeletedFile } from './local-imports.js'
import { matchTests, sameSkips, type LocatedTest, type TestDiff } from './match.js'
import { skipAdded } from './skip-added.js'
import { suppressionAdded } from './suppression-added.js'
import { testDeleted } from './test-deleted.js'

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
    return { content, adapter, tests: tests.map(locate), suites: suites.map(locate),
      imports: isTestFile ? parsed.localImports() : [],
      suppressions: parsed.suppressions(), catches: parsed.emptyCatches() }
  } finally { parsed.dispose() }
}

export async function runRules(diffs: readonly FileDiff[], adapters: readonly LanguageAdapter[]): Promise<Finding[]> {
  const findings: Finding[] = []
  const files: TestDiff[] = []
  const suites: (TestDiff & { opaque: LocatedTest[] })[] = []
  const decreased = new Set<string>()
  const orphaned = new Set<string>()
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
  const { pairs, deleted } = matchTests(files)
  for (const test of deleted) {
    findings.push(testDeleted(test, {
      countDecreased: decreased.has(test.path), importedModuleDeleted: orphaned.has(test.path),
    }))
  }
  for (const file of files) {
    const old = sameSkips(file.before, pairs)
    for (const test of file.after) {
      const previous = pairs.get(test)
      findings.push(...skipAdded(test, previous ?? old(test)))
      if (previous) findings.push(...assertsRemoved(previous, test), ...assertWeakened(previous, test))
    }
  }
  // A visible test already reports the skips it inherits.
  const suitePairs = matchTests(suites).pairs
  for (const file of suites) {
    const old = sameSkips(file.before, suitePairs)
    for (const suite of file.opaque) findings.push(...skipAdded(suite, suitePairs.get(suite) ?? old(suite)))
  }
  return findings.filter(f => f.rule === 'SUPPRESSION_ADDED'
    || !ignored(f, (f.after ? retained : original).get(f.path) ?? []))
}
