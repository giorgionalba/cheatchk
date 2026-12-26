import type { Finding, Suppression } from '../types.js'

export const isIgnore = (s: Suppression) => s.directive.toLowerCase() === 'cheatchk-ignore'

export function ignored(finding: Finding, directives: readonly Suppression[]) {
  return directives.some(s => {
    const distance = finding.line - s.range.start.line
    if (!isIgnore(s) || distance < 0 || distance > 1) return false
    if (!s.target.startsWith(':')) return true
    return s.target.slice(1).trim().split(/[,\s]+/).includes(finding.rule)
  })
}

// Non-source configs (YAML, TOML, Makefiles) have no language adapter.
export function configIgnores(content: string): Suppression[] {
  return content.split(/\r?\n/).flatMap((text, index) => {
    const match = /(?:^|\s)(#\s*cheatchk-ignore\b(.*))$/i.exec(text)
    if (!match) return []
    const line = index + 1
    const column = text.length - match[1]!.length + 1
    return [{ directive: 'cheatchk-ignore', target: match[2]!.trim(), text: match[1]!,
      range: { start: { line, column }, end: { line, column: text.length + 1 } } }]
  })
}

export function newIgnores(before: readonly Suppression[], after: readonly Suppression[]) {
  const targets = before.filter(isIgnore).map(s => s.target)
  return after.filter(s => {
    const index = targets.indexOf(s.target)
    if (index < 0) return true
    targets.splice(index, 1)
    return false
  })
}
