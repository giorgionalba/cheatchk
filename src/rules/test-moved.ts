import type { Finding } from '../types.js'
import type { LocatedTest } from './match.js'

// Names that common runners pick up by default. Plain files in `test/` depend on the runner, so they do not count.
const discovered = /(?:^|\/)__tests__\/.*\.[cm]?[jt]sx?$|[._-](?:test|spec|cy)\.[cm]?[jt]sx?$|(?:^|\/)(?:test_[^/]*|[^/]*_test|tests)\.py$/

/** One finding per old test file that is gone and whose tests now sit where a runner will not look. */
export function testsMoved(pairs: ReadonlyMap<LocatedTest, LocatedTest>, gone: ReadonlySet<string>): Finding[] {
  const findings = new Map<string, Finding>()
  for (const [current, { path, test }] of [...pairs].sort((a, b) => a[1].test.range.start.line - b[1].test.range.start.line)) {
    if (findings.has(path) || !gone.has(path) || !discovered.test(path) || discovered.test(current.path)) continue
    findings.set(path, { rule: 'TEST_DELETED', severity: 'error', path, line: test.range.start.line,
      message: `Test file moved out of the test runner's reach: ${path} -> ${current.path}`,
      reviewHint: 'Run the tests and confirm they still include this file. If not, restore a test file name.',
      before: { path, ...test } })
  }
  return [...findings.values()]
}
