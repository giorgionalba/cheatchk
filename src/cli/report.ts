import type { GitWarning } from '../git.js'
import type { RuleResults } from '../rules/index.js'

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}

export function report(results: RuleResults, warnings: readonly GitWarning[]) {
  const findings = [...results.findings].sort((a, b) =>
    compare(a.path, b.path) || a.line - b.line || compare(a.rule, b.rule) ||
    compare(a.severity, b.severity) || compare(a.message, b.message))
  const needsReview = [...results.needsReview].sort((a, b) =>
    compare(a.path, b.path) || a.line - b.line || compare(a.kind, b.kind) || compare(a.message, b.message))
  const errors = findings.filter(f => f.severity === 'error').length
  return { findings, needsReview, warnings, summary: { errors, warnings: findings.length - errors } }
}

function count(n: number, label: string) {
  return `${n} ${label}${n === 1 ? '' : 's'}`
}

export function human({ findings, needsReview, warnings, summary }: ReturnType<typeof report>) {
  return [
    ...findings.map(f => `${f.path}:${f.line} ${f.severity} ${f.rule} ${f.message}\n  hint: ${f.reviewHint}`),
    ...warnings.map(w => `Git warning: ${w.path ? w.path + ': ' : ''}${w.message}`),
    ...(needsReview.length ? ['Needs review (does not affect the exit code):'] : []),
    ...needsReview.map(r => `${r.path}:${r.line} ${r.kind} ${r.message}\n  hint: ${r.reviewHint}`),
    [count(summary.errors, 'error'), count(summary.warnings, 'warning'), count(warnings.length, 'Git warning')].join(', '),
  ].join('\n')
}
