import type { Node } from 'web-tree-sitter'
import type { LanguageAdapter, Modifier, ParsedFile, TestBlock } from '../types.js'
import { assertions } from './python-assertions.js'
import { imports } from './python-imports.js'
import { addedSuppressions, session } from './session.js'
import { children, testBlock } from './syntax.js'
import { grammar } from './wasm.js'

const name = (node: Node) => node.childForFieldName('name')?.text ?? ''
const definition = (node: Node) => node.parent?.type === 'decorated_definition' ? node.parent : node
const decorators = (node: Node) => children(definition(node)).filter(n => n.type === 'decorator')
const skip = /^@(?:pytest\.mark\.(?:skip|xfail)|unittest\.skip)\b/

function conditionalSkip(mark: Node) {
  if (!/^@(?:pytest\.mark\.skipif|unittest\.(?:skipIf|skipUnless))\b/.test(mark.text)) return false
  const args = mark.firstNamedChild?.childForFieldName('arguments')
  return children(args ?? null).some(arg => arg.childForFieldName('name')?.text !== 'reason')
}

function tests(root: Node, extract: ParsedFile['extractAssertions']) {
  const result: TestBlock[] = []
  for (const fn of root.descendantsOfType('function_definition')) {
    if (!name(fn).startsWith('test_')) continue
    const node = definition(fn)
    const container = node.parent
    const suite = container?.parent
    const marks = decorators(fn)
    const suites: string[] = []
    if (container?.type !== 'module') {
      if (suite?.type !== 'class_definition' || !name(suite).startsWith('Test')) continue
      suites.push(name(suite))
      marks.push(...decorators(suite))
    }
    const body = fn.childForFieldName('body')!
    const modifiers: Modifier[] = []
    if (marks.some(m => skip.test(m.text)) || body.descendantsOfType('call').some(c =>
      c.childForFieldName('function')?.text === 'pytest.skip')) modifiers.push('skip')
    if (marks.some(conditionalSkip)) modifiers.push('skipIf')
    const params = marks.find(m => /^@pytest\.mark\.parametrize\b/.test(m.text))
    result.push(testBlock(node, name(fn), suites, modifiers, body, params, extract))
  }
  return result
}

const grammarFor = () => grammar('python')
export const python: LanguageAdapter = {
  id: 'python', extensions: ['.py'], grammarFor, addedSuppressions,
  parse: file => session(file, grammarFor(), {
    isTestFile: (path, root) => /(?:^|[/\\])(?:tests?[/\\]|test_[^/\\]*\.py$)|_test\.py$/.test(path)
      || root.descendantsOfType(['class_definition', 'function_definition']).some(n =>
        name(n).startsWith(n.type === 'class_definition' ? 'Test' : 'test_')),
    tests, assertions, imports,
    directive: /^(?:type:\s*ignore|noqa|pylint:\s*disable|pragma:\s*no cover|ruff:\s*noqa|pyright:\s*ignore|cheatchk-ignore)\b/i,
    catches: root => root.descendantsOfType('except_clause').filter(node => {
      const statements = children(children(node).find(n => n.type === 'block') ?? null)
      return statements.length > 0 && statements.every(s => s.type === 'pass_statement' ||
        (s.type === 'expression_statement' && s.firstNamedChild?.type === 'ellipsis'))
    }),
  }),
}
