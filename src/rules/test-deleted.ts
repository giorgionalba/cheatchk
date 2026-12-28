import type { Finding } from '../types.js'
import { some } from './hint.js'
import type { LocatedTest } from './match.js'

export interface DeletionContext {
  /** The test count fell in a modified or deleted test file, rather than one test replacing another. */
  countDecreased: boolean
  /** The old test file imported a local module that the same diff deletes. */
  importedModuleDeleted: boolean
  /** Local modules the old test file imported that still exist. */
  survivingModules: readonly string[]
}

function hint({ importedModuleDeleted, survivingModules }: DeletionContext) {
  if (survivingModules.length) {
    return `Check whether the deleted test covered ${some(survivingModules)}: imported by the old test file ` +
      'and still present. If so, confirm another test covers that behavior.'
  }
  return importedModuleDeleted
    ? 'Confirm the deleted test covered only the local module that this diff also deletes.'
    : 'Find the code the deleted test covered and confirm it was removed or is covered by another test.'
}

export function testDeleted({ path, test }: LocatedTest, context: DeletionContext): Finding {
  const severity = context.countDecreased && !context.importedModuleDeleted ? 'error' : 'warning'
  return { rule: 'TEST_DELETED', severity, path, line: test.range.start.line,
    message: 'Deleted test: ' + test.fullName, reviewHint: hint(context), before: { path, ...test } }
}
