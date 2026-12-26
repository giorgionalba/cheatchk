import type { Node, Point } from 'web-tree-sitter'
import type { Assertion, AssertionKind, Fragment, Modifier, SourceRange, TestBlock } from '../types.js'

const position = ({ row, column }: Point) => ({ line: row + 1, column: column + 1 })
export function fragment(node: Node): Fragment {
  return { text: node.text, range: { start: position(node.startPosition), end: position(node.endPosition) } }
}

export function children(node: Node | null) {
  return node?.namedChildren.filter(n => n.type !== 'comment') ?? []
}

export function unwrap(node: Node): Node {
  const inner = node.type === 'parenthesized_expression' && children(node)[0]
  return inner ? unwrap(inner) : node
}

function tokens(node: Node, structured = false): string[] {
  if (node.type === 'comment') return []
  if (!node.childCount || ['string', 'template_string', 'regex'].includes(node.type)) return [node.text]
  const parts = node.children.flatMap(child => tokens(child, structured))
  // Block boundaries carry meaning even in languages without braces.
  return structured && node.type === 'block' ? ['<block>', ...parts, '</block>'] : parts
}

export function normalize(node: Node) {
  return tokens(unwrap(node)).map((token, i, all) =>
    !i || /^[.()\[\],]$/.test(token) || /^[.(\[]$/.test(all[i - 1]!) ? token : ' ' + token).join('')
}

function expression(node: Node) {
  return { ...fragment(node), normalized: normalize(node) }
}

export function assertion(node: Node, matcher: string, actual: Node | undefined,
  expected: Node[], kind: AssertionKind, rank: number, negated = false): Assertion {
  const family = kind === 'truthy' ? 'equality' : kind
  return { ...fragment(node), matcher, kind, negated, expected: expected.map(expression),
    ...(actual && { actual: expression(actual) }), strength: rank ? { family, rank } : null }
}

export function testBlock(node: Node, name: string, suites: string[], modifiers: Modifier[],
  body: Node | undefined, params: Node | undefined, assertions: (scope: SourceRange) => readonly Assertion[]): TestBlock {
  const fullName = [...suites, name].join(' > ')
  const source = body && fragment(body)
  const fingerprint = body && children(body).length === 0 && ['statement_block', 'block'].includes(body.type)
    ? undefined : body && JSON.stringify(tokens(body, true))
  return { ...fragment(node), name, suites, fullName, id: fullName + '@' + node.startIndex,
    body: source ?? null, assertions: source ? assertions(source.range) : [],
    modifiers: [...new Set(modifiers)], ...(fingerprint && { bodyFingerprint: fingerprint }),
    ...(params && { parameters: { source: fragment(params) } }) }
}
