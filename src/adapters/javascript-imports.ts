import type { Node } from 'web-tree-sitter'
import type { LocalImport } from '../types.js'
import { children, unwrap } from './syntax.js'

function source(node: Node) {
  if (node.type !== 'call_expression') return node.childForFieldName('source')
  const fn = node.childForFieldName('function')
  if (fn?.type !== 'import' && fn?.text !== 'require') return null
  const argument = children(node.childForFieldName('arguments'))[0]
  return argument && unwrap(argument)
}

/** Relative specifiers only. Bare packages, path aliases, and computed specifiers are skipped. */
export function imports(root: Node): LocalImport[] {
  // `import a = require('./a')` keeps its source on a nested clause.
  const nodes = root.descendantsOfType(['import_statement', 'import_require_clause', 'export_statement', 'call_expression'])
  return nodes.flatMap(node => {
    const literal = source(node)
    if (literal?.type !== 'string' && literal?.type !== 'template_string') return []
    const specifier = literal.text.slice(1, -1)
    if (!/^\.{1,2}(?:\/|$)/.test(specifier) || specifier.includes('${')) return []
    return [{ language: 'javascript', specifier }]
  })
}
