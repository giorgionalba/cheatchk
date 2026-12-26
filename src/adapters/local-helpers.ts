import type { Node } from 'web-tree-sitter'
import type { ParsedFile, TestBlock } from '../types.js'
import { fragment } from './syntax.js'

// Resolve direct calls to unambiguous file-level helpers without executing source.
export function localHelpers(root: Node, tests: TestBlock[], extract: ParsedFile['extractAssertions']) {
  if (!tests.length) return tests
  const testStarts = new Set(tests.map(t => t.range.start.line))
  const helpers = new Map<string, Node | null>()
  for (const node of root.namedChildren) {
    const declaration = node.type === 'export_statement' ? node.childForFieldName('declaration') : node
    if (!declaration) continue
    const definitions = declaration.type === 'lexical_declaration' ? declaration.namedChildren : [declaration]
    for (const definition of definitions) {
      const fn = definition.type === 'variable_declarator' ? definition.childForFieldName('value') : definition
      if (!fn || !['function_definition','function_declaration','arrow_function','function_expression'].includes(fn.type)) continue
      const name = definition.childForFieldName('name')?.text
      const body = fn.childForFieldName('body')
      if (name && body && !(fn.type === 'function_definition' && testStarts.has(fn.startPosition.row + 1))) helpers.set(name, helpers.has(name) ? null : body)
    }
  }
  if (!helpers.size) return tests
  return tests.map(test => {
    if (!test.body) return test
    const { start, end } = test.body.range
    const node = root.descendantForPosition({ row: start.line - 1, column: start.column - 1 },
      { row: end.line - 1, column: end.column - 1 })
    if (!node) return test
    const calls = node.descendantsOfType(['call', 'call_expression'])
    const delegated = calls.flatMap(call => {
      const fn = call.childForFieldName('function')
      const helper = fn?.type === 'identifier' && helpers.get(fn.text)
      return helper ? extract(fragment(helper).range) : []
    })
    return delegated.length ? { ...test, assertions: [...test.assertions, ...delegated] } : test
  })
}
