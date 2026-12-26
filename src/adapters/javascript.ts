import { extname } from 'node:path'
import type { Node } from 'web-tree-sitter'
import type { Expression, LanguageAdapter, Modifier, ParsedFile, SuiteBlock, TestBlock } from '../types.js'
import { assertions } from './javascript-assertions.js'
import { imports } from './javascript-imports.js'
import { bare, render } from './javascript-conditions.js'
import { fromFramework } from './javascript-scopes.js'
import { calledSkip, contextSkips, optionSkips, optionsLabel, property } from './javascript-skips.js'
import { addedSuppressions, session } from './session.js'
import { children, testBlock, unwrap } from './syntax.js'
import { grammar } from './wasm.js'

function grammarFor(path: string) {
  const ext = extname(path).toLowerCase()
  return grammar(ext === '.tsx' ? 'tsx' : /^\.[mc]?ts$/.test(ext) ? 'typescript' : 'javascript')
}

/** A modifier, with its condition when that is known. */
interface Mark { modifier: Modifier; condition?: Expression }

function registration(node: Node) {
  let fn = node.childForFieldName('function')
  const skips: Mark[] = []
  let params: Node | undefined
  let conditional = false
  if (fn?.type === 'call_expression') {
    const args = fn.childForFieldName('arguments')
    fn = fn.childForFieldName('function')
    const method = fn?.childForFieldName('property')?.text
    if (method === 'each') params = args ?? undefined
    else if (method === 'skipIf' || method === 'runIf') {
      const condition = children(args)[0]
      conditional = !!condition
      skips.push(condition ? calledSkip(condition, method) : { modifier: 'skip' })
    } else return
    fn = fn?.childForFieldName('object') ?? null
  }
  while (fn?.type === 'member_expression') {
    const prop = fn.childForFieldName('property')?.text
    if (prop !== 'skip' && prop !== 'only' && prop !== 'todo') return
    skips.push({ modifier: prop })
    fn = fn.childForFieldName('object')
  }
  if (!fn || !/^(test|it|describe|suite|xit|xtest|fit|xdescribe|fdescribe)$/.test(fn.text)) return
  if (fn.text.startsWith('x')) skips.push({ modifier: 'skip' })
  if (fn.text.startsWith('f')) skips.push({ modifier: 'only' })
  const args = children(node.childForFieldName('arguments')).map(bare)
  const title = args[0]
  if (!title) return
  const stringTitle = ['string', 'template_string'].includes(unwrap(title).type)
  // Playwright's test.skip(condition) looks like a registration without a literal title.
  if (!conditional && fn.text === 'test' && skips[0]?.modifier === 'skip' && !stringTitle) skips[0] = { modifier: 'skipIf' }
  const callback = args.slice().reverse().find(arg => ['arrow_function', 'function_expression', 'generator_function'].includes(arg.type))
  const body = callback?.childForFieldName('body') ?? undefined
  // node:test also accepts the options first, with the name inside them.
  const named = title.type === 'object' ? property(title, 'name') : title
  const label = named && bare(named)
  const name = title === callback ? '<anonymous>' : !label ? optionsLabel(title) :
    ['string', 'template_string'].includes(label.type) ? render(label).text.slice(1, -1) : render(label).text
  const identifier = fn
  const options = optionSkips(args)
  if (options.length && fromFramework(identifier)) skips.push(...options)
  return { name, args, body, callback, params, skips, identifier, suite: /(?:describe|suite)$/.test(fn.text) }
}

const block = (node: Node, name: string, suites: readonly { name: string }[], marks: readonly Mark[],
  body: Node | undefined, params: Node | undefined, extract: ParsedFile['extractAssertions']): TestBlock => {
  const skipConditions = marks.flatMap(mark => mark.condition ?? [])
  return { ...testBlock(node, name, suites.map(s => s.name), marks.map(mark => mark.modifier), body, params, extract),
    ...(skipConditions.length > 0 && { skipConditions }) }
}

function tests(root: Node, extract: ParsedFile['extractAssertions']) {
  const result: TestBlock[] = []
  // Vitest's context.skip(condition, note) takes a condition. In node:test the argument is only a message.
  const vitest = root.descendantsOfType('import_statement').some(node =>
    node.childForFieldName('source')?.text.slice(1, -1) === 'vitest')
  walk(root, (node, item, suites) => {
    if (item.suite) return
    // The first parameter of an `.each` callback is a data row, not the test context.
    const inner = item.callback && !item.params ? contextSkips(item.callback, vitest) : []
    const marks = [...suites.flatMap(s => s.skips), ...item.skips,
      ...(inner.length && fromFramework(item.identifier) ? inner : [])]
    result.push(block(node, item.name, suites, marks, item.body, item.params, extract))
  })
  return result
}

type Registration = NonNullable<ReturnType<typeof registration>>
type Suite = Registration & { visible: boolean }

/** Visits registrations in source order, each with the suites around it. */
function walk(root: Node, visit: (node: Node, item: Suite, suites: readonly Suite[]) => void) {
  const suites: Suite[] = []
  for (const node of root.descendantsOfType('call_expression')) {
    const found = registration(node)
    if (!found) continue
    const item = { ...found, visible: false }
    while (suites.length && suites.at(-1)!.body!.endIndex <= node.startIndex) suites.pop()
    for (const suite of suites) suite.visible = true
    visit(node, item, suites)
    if (item.suite && item.body) suites.push(item)
  }
}

function suites(root: Node) {
  const found: { item: Suite; suite: TestBlock }[] = []
  walk(root, (node, item, parents) => {
    if (!item.suite) return
    // `describe(name, registerTests)` has no body of its own, so the reference stands in for it.
    const body = item.body ?? item.args.slice(1).reverse().find(arg => arg.type !== 'object')
    const marks = [...parents.flatMap(s => s.skips), ...item.skips]
    found.push({ item, suite: block(node, item.name, parents, marks, body, item.params, () => []) })
  })
  return found.map(({ item, suite }): SuiteBlock => ({ ...suite, opaque: !item.visible && fromFramework(item.identifier)
    && (item.body ? item.body.descendantsOfType('call_expression').length > 0 : suite.body !== null) }))
}

export const javascript: LanguageAdapter = {
  id: 'javascript',
  extensions: ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'],
  grammarFor, addedSuppressions,
  parse: file => session(file, grammarFor(file.path), {
    isTestFile: (path, root) => /(?:^|[/\\])(?:__tests__|tests?)[/\\]|\.(?:spec|test)\./.test(path)
      || root.descendantsOfType('call_expression').some(registration),
    tests, suites, assertions, imports,
    directive: /^(?:@ts-(?:ignore|expect-error|nocheck)|eslint-disable(?:-next-line|-line)?|biome-ignore|(?:istanbul|c8|v8)\s+ignore|cheatchk-ignore)\b/,
    catches: root => root.descendantsOfType('catch_clause').filter(node =>
      children(node.childForFieldName('body')).length === 0),
  }),
}
