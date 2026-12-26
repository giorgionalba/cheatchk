import type { Node } from 'web-tree-sitter'
import type { Assertion, AssertionKind } from '../types.js'
import { assertion, children } from './syntax.js'

const strengths = new Map<string, [AssertionKind, number]>()
function register(kind: AssertionKind, rank: number, names: string) {
  for (const name of names.split(' ')) strengths.set(name, [kind, rank])
}
register('equality', 4, 'toStrictEqual')
register('equality', 3, 'toEqual toBe deepStrictEqual deepEqual strictEqual equal notEqual notStrictEqual notDeepEqual notDeepStrictEqual')
register('equality', 2, 'toMatchObject toContainEqual')
register('equality', 1, 'toBeDefined toBeNull toBeUndefined')
register('truthy', 1, 'toBeTruthy toBeFalsy ok assert')
register('contains', 2, 'toContain toMatch toHaveProperty match includes include')
register('comparison', 2, 'toBeGreaterThan toBeLessThan toBeCloseTo toBeGreaterThanOrEqual toBeLessThanOrEqual')
register('snapshot', 0, 'toMatchSnapshot toMatchInlineSnapshot')

function fromCall(node: Node): Assertion | undefined {
  let fn = node.childForFieldName('function')
  const args = children(node.childForFieldName('arguments'))
  const chain: string[] = []
  while (fn?.type === 'member_expression') {
    chain.unshift(fn.childForFieldName('property')!.text)
    fn = fn.childForFieldName('object')
  }
  let actual: Node | undefined
  let matcher: string
  let expected: Node[]
  if (fn?.type === 'identifier' && fn.text === 'assert') {
    matcher = chain.at(-1) ?? 'assert'
    actual = args[0]
    // The trailing Node/Chai argument is diagnostic, never an expected value.
    expected = /^(assert|ok|isTrue|isFalse|isNull|isDefined|isUndefined|doesNotThrow|doesNotReject)$/.test(matcher)
      ? [] : args.slice(1, 2)
    if (/^(throws|rejects)$/.test(matcher) && expected[0]?.type === 'string') expected = []
  } else if (fn?.type === 'call_expression' && fn.childForFieldName('function')?.text === 'expect' && chain.length) {
    actual = children(fn.childForFieldName('arguments'))[0]
    matcher = chain.pop()!
    expected = args
  } else return
  const [kind, rank] = strengths.get(matcher) ?? ['other', 0]
  const negated = chain.includes('not') || /^(not[A-Z]|doesNot|toBeFalsy$)/.test(matcher)
  if (/^(toThrow|toThrowError|throws|rejects)$/.test(matcher)) {
    return assertion(node, matcher, actual, expected, 'throws', expected.length ? 3 : 1, negated)
  }
  return assertion(node, matcher, actual, expected, kind, rank, negated)
}

export function assertions(root: Node) {
  return root.descendantsOfType('call_expression').flatMap(node => fromCall(node) ?? [])
}
