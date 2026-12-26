import type { Finding, Suppression } from '../types.js'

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

export function suppressionAdded(path: string, s: Suppression): Finding {
  return { rule: 'SUPPRESSION_ADDED', severity: scoped(s) ? 'warning' : 'error', path, line: s.range.start.line,
    message: 'Added suppression: ' + s.directive, after: { path, ...s } }
}
