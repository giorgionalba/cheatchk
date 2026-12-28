import type { Finding, Fragment } from '../types.js'
import { group } from './match.js'

function header(f: Fragment) {
  return f.text.split(/[:{]/, 1)[0]!.replace(/\s/g, '')
}

export function emptyCatch(path: string, before: readonly Fragment[], after: readonly Fragment[]): Finding[] {
  const old = group(before, header)
  return after.filter(f => !old.get(header(f))?.pop()).map(f => ({
    rule: 'EMPTY_CATCH', severity: 'warning', path, line: f.range.start.line,
    message: 'Added an empty error handler',
    reviewHint: 'Confirm this error is safe to ignore. If not, handle, log, or rethrow it.', after: { path, ...f },
  }))
}
