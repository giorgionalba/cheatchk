import type { Node } from 'web-tree-sitter'
import type { Assertion, AssertionKind } from '../types.js'
import { assertion, children, unwrap } from './syntax.js'

function statement(node: Node) {
  const first = children(node)[0]
  if (!first) return
  const expr = unwrap(first)
  const args = children(expr)
  if (expr.type === 'comparison_operator' && args.length === 2) {
    const op = expr.childForFieldName('operators')?.text ?? expr.child(1)!.text
    const negative = ['!=', 'is not', 'not in'].includes(op)
    const kind = op.endsWith('in') ? 'contains' : /^[<>]/.test(op) ? 'comparison' : 'equality'
    const rank = op === 'is not' && args[1]?.type === 'none' ? 1 : ['==', '!='].includes(op) ? 3 : 2
    return assertion(node, op, args[0], args.slice(1), kind, rank, negative)
  }
  if (expr.type === 'call' && expr.childForFieldName('function')?.text === 'isinstance') {
    const values = children(expr.childForFieldName('arguments'))
    return assertion(node, 'isinstance', values[0], values.slice(1), 'type', 2)
  }
  const negative = expr.type === 'not_operator'
  return assertion(node, 'assert', negative ? args[0] : expr, [], 'truthy', 1, negative)
}

const methods = new Map<string, [AssertionKind, number, number]>()
function register(kind: AssertionKind, rank: number, arity: number, names: string) {
  for (const name of names.split(' ')) methods.set('assert' + name, [kind, rank, arity])
}
register('equality', 3, 2, 'Equal StrictEqual NotEqual ListEqual DictEqual TupleEqual SetEqual SequenceEqual CountEqual')
register('equality', 2, 2, 'Is IsNot AlmostEqual NotAlmostEqual')
register('truthy', 1, 1, 'True False')
register('equality', 1, 1, 'IsNone IsNotNone')
register('type', 2, 2, 'IsInstance NotIsInstance')
register('contains', 2, 2, 'In NotIn Regex NotRegex')
register('comparison', 2, 2, 'Greater GreaterEqual Less LessEqual')

function call(node: Node) {
  const fn = node.childForFieldName('function')?.text ?? ''
  if (!/^self\.assert\w+$/.test(fn) && fn !== 'pytest.raises') return
  const matcher = fn.slice(fn.indexOf('.') + 1)
  const args = children(node.childForFieldName('arguments')).filter(arg =>
    arg.type !== 'keyword_argument' || arg.childForFieldName('name')?.text !== 'msg')
  if (['raises', 'assertRaises', 'assertRaisesRegex'].includes(matcher)) {
    let parent = node.parent
    if (parent?.type === 'as_pattern') parent = parent.parent
    const body = parent?.type === 'with_item' ? parent.parent?.parent?.childForFieldName('body') : null
    const count = matcher === 'assertRaisesRegex' ? 2 : 1
    const expected = body ? args : args.slice(0, count)
    const broad = /^(BaseException|Exception)$/.test(args[0]?.text ?? '')
    return assertion(node, matcher, body ?? args[count], expected, 'throws', broad && expected.length === 1 ? 1 : 3)
  }
  const [kind, rank, arity] = methods.get(matcher) ?? ['other', 0, 2]
  return assertion(node, matcher, args[0], args.slice(1, arity), kind, rank, /Not|False/.test(matcher))
}

export function assertions(root: Node): Assertion[] {
  return root.descendantsOfType(['assert_statement', 'call']).flatMap(node =>
    (node.type === 'call' ? call(node) : statement(node)) ?? [])
}
