import type { Node } from 'web-tree-sitter'
import type { LocalImport } from '../types.js'

/** The dotted name without its alias. */
function dotted(node: Node) {
  return (node.type === 'aliased_import' ? node.childForFieldName('name')! : node)
    .descendantsOfType('identifier').map(part => part.text)
}

/** Absolute imports are included because syntax alone cannot tell local modules from packages. */
export function imports(root: Node): LocalImport[] {
  return root.descendantsOfType(['import_statement', 'import_from_statement']).flatMap((node): LocalImport[] => {
    const names = node.childrenForFieldName('name').map(dotted)
    if (node.type === 'import_statement') {
      return names.map(module => ({ language: 'python', level: 0, module, names: [] }))
    }
    const from = node.childForFieldName('module_name')
    if (!from) return []
    const level = /^[.\s]*/.exec(from.text)![0].replace(/\s/g, '').length
    return [{ language: 'python', level, module: dotted(from), names: names.map(parts => parts.join('.')) }]
  })
}
