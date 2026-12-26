import type { GitWarning } from '../git.js'
import type { Finding } from '../types.js'

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}

export function report(results: readonly Finding[], warnings: readonly GitWarning[]) {
  const findings = [...results].sort((a, b) =>
    compare(a.path, b.path) || a.line - b.line || compare(a.rule, b.rule) ||
    compare(a.severity, b.severity) || compare(a.message, b.message))
  const errors = findings.filter(f => f.severity === 'error').length
  return { findings, warnings, summary: { errors, warnings: findings.length - errors } }
}

function count(n: number, label: string) {
  return `${n} ${label}${n === 1 ? '' : 's'}`
}

export function human({ findings, warnings, summary }: ReturnType<typeof report>) {
  return [
    ...findings.map(f => `${f.path}:${f.line} ${f.severity} ${f.rule} ${f.message}`),
    ...warnings.map(w => `Git warning: ${w.path ? w.path + ': ' : ''}${w.message}`),
    [count(summary.errors, 'error'), count(summary.warnings, 'warning'), count(warnings.length, 'Git warning')].join(', '),
  ].join('\n')
}
