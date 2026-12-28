import type { Finding, Suppression } from '../types.js'
import { isIgnore } from './ignore.js'

function scoped({ directive, target }: Suppression): boolean {
  switch (directive.toLowerCase()) {
    case 'eslint-disable-line':
    case 'eslint-disable-next-line':
      return /^@?[\w$][\w$/@.-]*(?:,|\s|$)/.test(target)
    case 'biome-ignore':
      return /^lint\/[\w-]+(?:\/[\w-]+)*(?:[:\s]|$)/.test(target)
    case 'noqa':
    case 'ruff: noqa':
      return /^:\s*[a-z]+\d+\b/i.test(target)
    case 'type: ignore':
    case 'pyright: ignore':
      return /^\[\s*[\w.-]+(?:\s*,\s*[\w.-]+)*\s*\]/.test(target)
    case 'pylint: disable':
      return /^=\s*[\w-]+(?:,|\s|$)/.test(target)
    default:
      return false
  }
}

function hint(s: Suppression) {
  if (isIgnore(s)) return 'Confirm a person approved this ignore: once merged, it silences findings on its line and the next.'
  if (/^(?:istanbul|c8|v8|pragma)/i.test(s.directive)) {
    return `Confirm the code that ${s.directive} hides from coverage does not need a test.`
  }
  return `Remove ${s.directive}, run the tool it silences, and confirm the report it hides is not a real problem.`
}

export function suppressionAdded(path: string, s: Suppression): Finding {
  return { rule: 'SUPPRESSION_ADDED', severity: scoped(s) ? 'warning' : 'error', path, line: s.range.start.line,
    message: 'Added suppression: ' + s.directive, reviewHint: hint(s), after: { path, ...s } }
}
