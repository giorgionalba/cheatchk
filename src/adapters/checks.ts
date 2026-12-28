import type { Node } from 'web-tree-sitter'
import type { Assertion, Expectation, ExpectedValue, Locator, SourceRange, TestBlock, TestChecks, ToleranceCall } from '../types.js'
import { children, fragment } from './syntax.js'

const CALLS = ['call', 'call_expression']

function callee(call: Node) {
  const fn = call.childForFieldName('function')
  const object = fn?.childForFieldName('object') ?? null
  const name = (fn?.childForFieldName('property') ?? fn?.childForFieldName('attribute') ?? fn)?.text ?? ''
  return { name, object }
}

/** Positions of the numeric tolerances in each Python call. Other positions are empty. */
const pythonTolerances: Record<string, readonly string[]> = {
  approx: ['', 'rel', 'abs'],
  isclose: ['', '', 'rtol', 'atol'], allclose: ['', '', 'rtol', 'atol'],
  assert_allclose: ['', '', 'rtol', 'atol'], assert_close: [],
  assertAlmostEqual: ['', '', 'places', '', 'delta'], assertNotAlmostEqual: ['', '', 'places', '', 'delta'],
  assert_almost_equal: ['', '', 'decimal'], assert_array_almost_equal: ['', '', 'decimal'],
}
const toleranceKeyword = /^(?:rel|abs|rel_tol|abs_tol|rtol|atol|places|delta|decimal)$/

function javascriptTolerances(name: string, object: Node | null): readonly string[] | undefined {
  if (name === 'toBeCloseTo') return ['', 'numDigits']
  if (name !== 'closeTo' && name !== 'approximately') return
  if (/^expect(?:\.not)?$/.test(object?.text ?? '')) return ['', 'numDigits']
  return object?.text === 'assert' ? ['', '', 'delta'] : ['', 'delta']
}

/** The tolerance arguments of a call that accepts them, or undefined for any other call. */
function tolerances(call: Node) {
  if (!CALLS.includes(call.type)) return
  const { name, object } = callee(call)
  const python = call.type === 'call'
  const positions = python ? Object.hasOwn(pythonTolerances, name) && pythonTolerances[name]
    : javascriptTolerances(name, object)
  if (!positions) return
  return children(call.childForFieldName('arguments')).flatMap((node, index) => {
    const keyword = node.type === 'keyword_argument' ? node.childForFieldName('name')!.text : undefined
    const label = keyword === undefined ? positions[index] : toleranceKeyword.test(keyword) && keyword
    return label ? [{ node, name: label, value: (keyword ? node.childForFieldName('value')! : node).text }] : []
  })
}

/** Tells whether a node is the tolerance or another argument of a call that accepts a tolerance. */
function toleranceRole(node: Node) {
  const list = node.parent
  const found = list && /^(?:arguments|argument_list)$/.test(list.type) && list.parent && tolerances(list.parent)
  return !found ? undefined : found.some(t => t.node.id === node.id) ? 'tolerance' : 'compared'
}

const typeAssertions = ['as_expression', 'satisfies_expression', 'non_null_expression']
function bare(node: Node): Node {
  const inner = ['parenthesized_expression', ...typeAssertions].includes(node.type) && children(node)[0]
  return inner ? bare(inner) : node
}

function tokens(node: Node): string[] {
  if (node.type === 'comment' || toleranceRole(node) === 'tolerance') return []
  if (typeAssertions.includes(node.type)) return tokens(children(node)[0]!)
  if (['string', 'template_string', 'regex'].includes(node.type)) {
    const [, quote, content] = /^(["'`])([^\\"'`]*)\1$/.exec(node.text) ?? []
    return [quote && !content!.includes('${') ? JSON.stringify(content) : node.text]
  }
  if (/^(?:number|integer|float)$/.test(node.type)) return [node.text.replaceAll('_', '')]
  return node.childCount ? node.children.flatMap(tokens) : [node.text]
}

/** Normalized text without layout, comments, quote style, trailing commas, or tolerances. */
function canonical(node: Node) {
  return tokens(bare(node)).filter((token, i, all) => token !== ';'
    && !(token === ',' && (i + 1 === all.length || /^[,)\]}]$/.test(all[i + 1]!))))
    .map((token, i, all) => !i || /^[.()\[\],:]$/.test(token) || /^[.(\[]$/.test(all[i - 1]!) ? token : ' ' + token).join('')
}

const literal = /^(?:object|dictionary|array|list|tuple|string|number|integer|float|true|false|none|null|unary_expression|unary_operator)$/

function keyName(key: Node) {
  const text = ['property_identifier', 'shorthand_property_identifier'].includes(key.type) ? key.text : canonical(key)
  return text.replace(/^"([\w$-]+)"$/, '$1')
}

function expectedValues(source: Node, path: readonly string[] = [], approximate = false): ExpectedValue[] {
  const node = bare(source)
  approximate ||= toleranceRole(source) === 'compared'
  // `approx(5)` expects 5, compared with a tolerance.
  const compared = tolerances(node) && children(node.childForFieldName('arguments'))[0]
  if (compared) return expectedValues(compared, path, true)
  const items = children(node)
  if (/^(?:object|dictionary)$/.test(node.type) && items.length) {
    return items.flatMap(item => {
      const key = item.childForFieldName('key')
      const value = item.childForFieldName('value')
      return key && value ? expectedValues(value, [...path, keyName(key)], approximate)
        : [{ path: [...path, keyName(item.childForFieldName('name') ?? item)], value: canonical(item), approximate }]
    })
  }
  if (/^(?:array|list|tuple)$/.test(node.type)) {
    return [...items.flatMap((item, i) => expectedValues(item, [...path, `[${i}]`], approximate)),
      { path: [...path, '[length]'], value: String(items.length), approximate }]
  }
  return [{ path, value: canonical(node), approximate }]
}

const selector = /^(?:locator|frameLocator|querySelector(?:All)?|(?:get|query|find)(?:All)?By[A-Z]\w*|frame_locator|get_by_[a-z_]+)$/
const refinement = /^(?:first|last|nth|filter)$/

function locator(call: Node): Locator | undefined {
  const parts: { name: string; args: Node }[] = []
  let node: Node | null = call
  while (node && CALLS.includes(node.type)) {
    const { name, object } = callee(node)
    const args = node.childForFieldName('arguments')
    if (!args || !(selector.test(name) || refinement.test(name))) break
    parts.unshift({ name, args })
    node = object
  }
  if (!parts.length || !selector.test(parts[0]!.name)) return
  // Only the whole chain counts.
  const next = call.parent?.parent
  if (next && CALLS.includes(next.type) && callee(next).object?.id === call.id
    && (selector.test(callee(next).name) || refinement.test(callee(next).name))) return
  const target = parts.length === 1 && children(parts[0]!.args)[0]
  return { ...fragment(call), text: parts.map(p => p.name + p.args.text).join('.'),
    key: parts.map(p => p.name + canonical(p.args)).join('.'),
    broad: !!target && /^"(?:body|html|:root|\*)"$/.test(canonical(target)) }
}

function toleranceCall(call: Node): ToleranceCall | undefined {
  const found = tolerances(call)
  if (!found) return
  const { name } = callee(call)
  return { ...fragment(call), name, text: name + call.childForFieldName('arguments')!.text,
    key: canonical(call), tolerances: found.map(({ name, value }) => ({ name, value })) }
}

const point = ({ line, column }: SourceRange['start']) => ({ row: line - 1, column: column - 1 })

export function checks(root: Node, { body, assertions }: TestBlock): TestChecks {
  const at = (range: SourceRange) => root.descendantForPosition(point(range.start), point(range.end))!
  function expectation({ text, range, negated, actual, expected }: Assertion): Expectation[] {
    if (!actual || !expected.length) return []
    let subject = at(actual.range)
    let nodes = expected.map(e => at(e.range)).filter(node => toleranceRole(node) !== 'tolerance')
    // `assert 5 == x` checks x.
    if (nodes.length === 1 && literal.test(bare(subject).type) && !literal.test(bare(nodes[0]!).type)) {
      [subject, nodes] = [nodes[0]!, [subject]]
    }
    return [{ text, range, subject: JSON.stringify([negated, canonical(subject)]),
      expectedText: nodes.map(node => node.text).join(', '),
      values: nodes.length === 1 ? expectedValues(nodes[0]!)
        : nodes.flatMap((node, i) => expectedValues(node, [`argument ${i + 1}`])) }]
  }
  const scope = body && at(body.range)
  // Assertions from a local helper lie outside the body.
  const outside = assertions.map(a => at(a.range)).filter(node =>
    !scope || node.startIndex < scope.startIndex || node.endIndex > scope.endIndex)
  const calls = new Map([...(scope ? [scope] : []), ...outside]
    .flatMap(node => node.descendantsOfType(CALLS)).map(call => [call.id, call]))
  return {
    expectations: assertions.flatMap(expectation),
    tolerances: [...calls.values()].flatMap(call => toleranceCall(call) ?? []),
    locators: [...calls.values()].flatMap(call => locator(call) ?? []),
  }
}
