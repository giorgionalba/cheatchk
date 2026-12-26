import { extname } from 'node:path'
import type { Node } from 'web-tree-sitter'
import type { LanguageAdapter, Modifier, ParsedFile, TestBlock } from '../types.js'
import { assertions } from './javascript-assertions.js'
import { imports } from './javascript-imports.js'
import { addedSuppressions, session } from './session.js'
import { children, testBlock, unwrap } from './syntax.js'
import { grammar } from './wasm.js'

function grammarFor(path: string) {
  const ext = extname(path).toLowerCase()
  return grammar(ext === '.tsx' ? 'tsx' : /^\.[mc]?ts$/.test(ext) ? 'typescript' : 'javascript')
}

function registration(node: Node) {
  let fn = node.childForFieldName('function')
  const modifiers: Modifier[] = []
  let params: Node | undefined
  if (fn?.type === 'call_expression') {
    const args = fn.childForFieldName('arguments')
    fn = fn.childForFieldName('function')
    const method = fn?.childForFieldName('property')?.text
    if (method === 'each') params = args ?? undefined
    else if (method === 'skipIf' || method === 'runIf') {
      modifiers.push(children(args).length ? 'skipIf' : 'skip')
    } else return
    fn = fn?.childForFieldName('object') ?? null
  }
  while (fn?.type === 'member_expression') {
    const prop = fn.childForFieldName('property')?.text
    if (prop !== 'skip' && prop !== 'only' && prop !== 'todo') return
    modifiers.push(prop)
    fn = fn.childForFieldName('object')
  }
  if (!fn || !/^(test|it|describe|xit|xtest|fit|xdescribe|fdescribe)$/.test(fn.text)) return
  if (fn.text.startsWith('x')) modifiers.push('skip')
  if (fn.text.startsWith('f')) modifiers.push('only')
  const args = children(node.childForFieldName('arguments'))
  const title = args[0]
  if (!title) return
  const stringTitle = ['string', 'template_string'].includes(unwrap(title).type)
  if (fn.text === 'test' && modifiers[0] === 'skip' && !stringTitle) modifiers[0] = 'skipIf'
  const callback = args.slice().reverse().find(arg => ['arrow_function', 'function_expression'].includes(arg.type))
  const body = callback?.childForFieldName('body') ?? undefined
  const name = title === callback ? '<anonymous>' :
    ['string', 'template_string'].includes(title.type) ? title.text.slice(1, -1) : title.text
  return { name, body, params, modifiers, suite: fn.text.endsWith('describe') }
}

function tests(root: Node, extract: ParsedFile['extractAssertions']) {
  const result: TestBlock[] = []
  const suites: { end: number; name: string; modifiers: Modifier[] }[] = []
  for (const node of root.descendantsOfType('call_expression')) {
    const item = registration(node)
    if (!item) continue
    while (suites.length && suites.at(-1)!.end <= node.startIndex) suites.pop()
    if (item.suite) {
      if (item.body) suites.push({ ...item, end: item.body.endIndex })
      continue
    }
    result.push(testBlock(node, item.name, suites.map(s => s.name),
      [...suites.flatMap(s => s.modifiers), ...item.modifiers], item.body, item.params, extract))
  }
  return result
}

export const javascript: LanguageAdapter = {
  id: 'javascript',
  extensions: ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'],
  grammarFor, addedSuppressions,
  parse: file => session(file, grammarFor(file.path), {
    isTestFile: (path, root) => /(?:^|[/\\])(?:__tests__|tests?)[/\\]|\.(?:spec|test)\./.test(path)
      || root.descendantsOfType('call_expression').some(registration),
    tests, assertions, imports,
    directive: /^(?:@ts-(?:ignore|expect-error|nocheck)|eslint-disable(?:-next-line|-line)?|biome-ignore|(?:istanbul|c8|v8)\s+ignore|cheatchk-ignore)\b/,
    catches: root => root.descendantsOfType('catch_clause').filter(node =>
      children(node.childForFieldName('body')).length === 0),
  }),
}
