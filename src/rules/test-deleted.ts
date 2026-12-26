import type { Finding } from '../types.js'
import type { LocatedTest } from './match.js'

export interface DeletionContext {
  /** The test count fell in a modified or deleted test file, rather than one test replacing another. */
  countDecreased: boolean
  /** The old test file imported a local module that the same diff deletes. */
  importedModuleDeleted: boolean
}

export function testDeleted({ path, test }: LocatedTest, context: DeletionContext): Finding {
  const severity = context.countDecreased && !context.importedModuleDeleted ? 'error' : 'warning'
  return { rule: 'TEST_DELETED', severity, path, line: test.range.start.line,
    message: 'Deleted test: ' + test.fullName, before: { path, ...test } }
}
