import { createRequire } from 'node:module'
import { Language, Parser } from 'web-tree-sitter'
import type { Grammar, SourceFile } from '../types.js'

const require = createRequire(import.meta.url)
let ready: Promise<void> | undefined
const languages = new Map<string, Promise<Language>>()

export function grammar(name: string): Grammar {
  return {
    packageName: 'tree-sitter-' + (name === 'tsx' ? 'typescript' : name),
    wasmFile: 'tree-sitter-' + name + '.wasm',
  }
}

function load({ packageName, wasmFile }: Grammar) {
  const key = packageName + '/' + wasmFile
  let pending = languages.get(key)
  if (!pending) {
    ready ??= Parser.init()
    pending = ready.then(() => Language.load(require.resolve(key))).catch(cause => {
      throw new Error('Failed to load ' + key, { cause })
    })
    languages.set(key, pending)
  }
  return pending
}

export async function parseTree(file: SourceFile, spec: Grammar) {
  const language = await load(spec)
  const parser = new Parser()
  try {
    parser.setLanguage(language)
    const tree = parser.parse(file.content)
    if (!tree) throw new Error('Tree-sitter failed to parse ' + file.path)
    let disposed = false
    return {
      root() {
        if (disposed) throw new Error('Session closed')
        return tree.rootNode
      },
      dispose() {
        if (disposed) return
        disposed = true
        try { tree.delete() } finally { parser.delete() }
      },
    }
  } catch (error) {
    parser.delete()
    throw error
  }
}
