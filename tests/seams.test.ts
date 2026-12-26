import { readFileSync, readdirSync } from 'node:fs'
import { relative, resolve, dirname, sep } from 'node:path'
import { expect, it } from 'vitest'
import { grammar, parseTree } from '../src/adapters/wasm.js'

function forbidden(from: string, spec: string) {
  const target = spec.startsWith('.') || spec.startsWith('/')
    ? relative('src', resolve('src', dirname(from), spec)).split(sep).join('/')
    : spec.replace(/^src\//, '')
  if (!/^cli(\/|\.ts$)/.test(from) && /^cli(\/|\.[jt]s$|$)/.test(target)) return true
  const git = /^git(?:\.[jt]s)?$/.test(target)
  const adapters = /^adapters(\/|$)/.test(target)
  const rules = /^rules(\/|$)/.test(target)
  if (from === 'types.ts') return git || adapters || rules
  if (from === 'git.ts') return adapters || rules
  if (from.startsWith('adapters/')) return git || rules
  return from.startsWith('rules/') && (adapters || /^web-tree-sitter(\/|$)/.test(target))
}

it('keeps imports and re-exports within the architectural boundaries', async () => {
  const violations: string[] = []
  for (const path of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!path.endsWith('.ts')) continue
    const content = readFileSync(resolve('src', path), 'utf8')
    const tree = await parseTree({ path, content }, grammar('typescript'))
    try {
      const root = tree.root()
      expect(root.hasError, path).toBe(false)
      for (const node of root.descendantsOfType(['import_statement', 'export_statement', 'call_expression'])) {
        const source = node.type === 'call_expression'
          ? node.childForFieldName('function')?.type === 'import'
            ? node.childForFieldName('arguments')?.firstNamedChild : null
          : node.childForFieldName('source')
        if (source?.type !== 'string' && source?.type !== 'template_string') continue
        const spec = source.text.slice(1, -1)
        if (forbidden(path.split(sep).join('/'), spec)) violations.push(path + ' → ' + spec)
      }
    } finally { tree.dispose() }
  }
  expect(violations).toEqual([])
})
