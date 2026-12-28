import { checks } from './checks.js'
import { localHelpers } from './local-helpers.js'
import type { Node } from 'web-tree-sitter'
import type { Assertion, Grammar, LocalImport, ParsedFile, Position, SourceFile, SourceRange, SuiteBlock, Suppression, TestBlock } from '../types.js'
import { fragment, normalize } from './syntax.js'
import { parseTree } from './wasm.js'

interface Queries {
  isTestFile(path: string, root: Node): boolean
  tests(root: Node, assertions: ParsedFile['extractAssertions']): TestBlock[]
  suites?(root: Node): SuiteBlock[]
  assertions(root: Node): Assertion[]
  directive: RegExp
  catches(root: Node): Node[]
  imports(root: Node): LocalImport[]
}

function suppressions(root: Node, directive: RegExp): Suppression[] {
  return root.descendantsOfType('comment').flatMap(node => {
    const text = node.text.replace(/^(?:\/\/|\/\*|#)|\*\/$/g, '')
    return text.split(/\r?\n/).flatMap(line => {
      const match = directive.exec(line.replace(/^\s*\*?\s*/, ''))
      if (!match) return []
      const target = match.input.slice(match[0].length).trim().replace(/\s+/g, ' ')
      return [{ ...fragment(node), directive: match[0].replace(/\s+/g, ' '), target }]
    })
  })
}

export function addedSuppressions(before: readonly Suppression[], after: readonly Suppression[]) {
  const counts = new Map<string, number>()
  const key = (s: Suppression) => JSON.stringify([s.directive, s.target])
  for (const s of before) counts.set(key(s), (counts.get(key(s)) ?? 0) + 1)
  return after.filter(s => {
    const count = counts.get(key(s)) ?? 0
    if (count) counts.set(key(s), count - 1)
    return !count
  })
}

const point = (p: Position) => ({ row: p.line - 1, column: p.column - 1 })
const compare = (a: Position, b: Position) => a.line - b.line || a.column - b.column

export async function session(file: SourceFile, spec: Grammar, queries: Queries): Promise<ParsedFile> {
  const { root, dispose } = await parseTree(file, spec)
  let all: Assertion[] | undefined
  function extractAssertions(scope: SourceRange) {
    const node = root()
    all ??= queries.assertions(node)
    // Tree-sitter returns descendants in source order. Skip preceding tests.
    let low = 0
    let high = all.length
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (compare(all[mid]!.range.start, scope.start) < 0) low = mid + 1
      else high = mid
    }
    const result: Assertion[] = []
    for (let i = low; i < all.length; i++) {
      const item = all[i]!
      if (compare(item.range.start, scope.end) >= 0) break
      if (compare(item.range.end, scope.end) <= 0) result.push(item)
    }
    return result
  }
  return {
    isTestFile: () => queries.isTestFile(file.path, root()),
    extractTests: () => localHelpers(root(), queries.tests(root(), extractAssertions), extractAssertions),
    extractSuites: () => queries.suites?.(root()) ?? [],
    extractAssertions,
    extractChecks: test => checks(root(), test),
    suppressions: () => suppressions(root(), queries.directive),
    emptyCatches: () => queries.catches(root()).map(fragment),
    localImports: () => queries.imports(root()),
    normalizeExpression({ start, end }) {
      const node = root().descendantForPosition(point(start), point(end))
      if (!node) throw new Error('Invalid source range')
      return normalize(node)
    },
    dispose,
  }
}
