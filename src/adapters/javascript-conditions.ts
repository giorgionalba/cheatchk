import type { Node } from 'web-tree-sitter'
import { children } from './syntax.js'

/** `op` is set when the text needs parentheses inside another expression. */
interface Shape { text: string; op?: string; negated?: Shape }
/** Whether an expression is truthy: a known constant, or a canonical form of the source. */
export type Truth = boolean | Shape

const compound = /^(?:binary|ternary|await|yield|assignment|augmented_assignment|sequence|update)_expression$|^arrow_function$/
const tight = /^(?:member_expression|subscript_expression|call_expression|arguments|array)$/

/** Drops parentheses and TypeScript type-only wrappers. */
export function bare(node: Node): Node {
  const wrapped = ['parenthesized_expression', 'as_expression', 'satisfies_expression', 'non_null_expression']
  for (;;) {
    // `<Type>value` puts the type first. Every other wrapper starts with the value.
    const inner = node.type === 'type_assertion' ? children(node)[1] : wrapped.includes(node.type) && children(node)[0]
    if (!inner) return node
    node = inner
  }
}

/** Far beyond handwritten code, and well within the call stack. */
const maxDepth = 300

function tooDeep(node: Node) {
  if (node.text.length < maxDepth) return false
  let level = [node]
  for (let depth = 0; level.length; depth++) {
    if (depth > maxDepth) return true
    level = level.flatMap(item => item.children)
  }
  return false
}

export const operator = (node: Node) => node.childForFieldName('operator')?.text ?? ''
const wrap = (shape: Shape) => shape.op ? `(${shape.text})` : shape.text
/** Unary, arithmetic and comparison operators bind tighter than `&&`, `||` and `??`. */
const binds = /^(?:!|~|typeof|void|delete|[=!]==?|[<>]=?|<<|>>>?|[-+*/%&|^]|\*\*|in|instanceof)$/
const operand = (shape: Shape, op: string) =>
  shape.op === op || binds.test(shape.op ?? '') ? shape.text : wrap(shape)

function quoted(text: string) {
  const inner = text.slice(1, -1)
  return /["\\]/.test(inner) ? text : `"${inner}"`
}

/** Literal text is significant. Comments and layout inside `${}` are not. */
function template(node: Node) {
  let text = ''
  let end = node.startIndex
  for (const child of children(node)) {
    if (child.type !== 'template_substitution') continue
    text += node.text.slice(end - node.startIndex, child.startIndex - node.startIndex)
      + '${' + children(child).map(value => canonical(value).text).join('') + '}'
    end = child.endIndex
  }
  return text + node.text.slice(end - node.startIndex)
}

/** Canonical text: comments, layout, quote style, trailing commas and redundant parentheses do not matter. */
function canonical(source: Node): Shape {
  const node = bare(source)
  if (node.type === 'string') return { text: quoted(node.text) }
  if (node.type === 'template_string') return { text: template(node) }
  if (!node.childCount || node.type === 'regex') return { text: node.text }
  if (node.type === 'formal_parameters') {
    // `x => y` and `(x) => y` differ only in layout.
    const [only, ...rest] = children(node)
    if (only && !rest.length && /^[\w$]+$/.test(only.text)) return { text: only.text }
  }
  const inHeader = [node.type, node.parent?.type].includes('for_statement')
  const op = operator(node)
  const parts = node.children.filter(child => child.type !== 'comment' && (child.type !== ';' || inHeader))
    .filter((child, i, all) => child.type !== ',' || !/^[)\]}]$/.test(all[i + 1]?.type ?? ''))
  if (node.type === 'unary_expression') {
    const argument = canonical(node.childForFieldName('argument')!)
    return { text: op + (/\w$/.test(op) ? ' ' : '') + wrap(argument), op }
  }
  if (tight.test(node.type)) {
    // Commas already delimit these operands, so only a receiver needs parentheses.
    const list = ['arguments', 'array'].includes(node.type)
    return { text: parts.map(child => child.type === ',' ? ', ' :
      list ? canonical(child).text : wrap(canonical(child))).join('') }
  }
  if (!compound.test(node.type)) return { text: parts.map(child => canonical(child).text).join(' ') }
  const logic = /^(?:&&|\|\||\?\?)$/.test(op)
  return { text: parts.map(child => {
    const part = canonical(child)
    return logic || bare(child).type === 'unary_expression' ? operand(part, op) : wrap(part)
  }).join(' '), op: op || node.type }
}

export function not(value: Truth): Truth {
  if (typeof value === 'boolean') return !value
  return value.negated ?? { text: '!' + wrap(value), op: '!', negated: value }
}

function logical(op: '&&' | '||', left: Truth, right: Truth): Truth {
  const absorbing = op === '||'
  if (left === absorbing || right === absorbing) return absorbing
  if (typeof left === 'boolean') return right
  if (typeof right === 'boolean' || left.text === right.text) return left
  return { text: `${operand(left, op)} ${op} ${operand(right, op)}`, op }
}
export const and = (left: Truth, right: Truth) => logical('&&', left, right)

/** Folds constants, so `ci && 'reason'` and `ci ? 'reason' : false` both mean `ci`. */
function fold(source: Node): Truth {
  const node = bare(source)
  if (/^(?:false|null|undefined|NaN)$/.test(node.text)) return false
  switch (node.type) {
    case 'true': case 'object': case 'array': case 'regex': case 'arrow_function': case 'function_expression':
      return true
    case 'string': return node.text.length > 2
    case 'number': return Number(node.text.replace(/[_n]/g, '')) !== 0
    case 'template_string': {
      // Any literal text makes the result nonempty, whatever is interpolated.
      const substitutions = children(node).filter(child => child.type === 'template_substitution')
      if (node.text.length - 2 > substitutions.reduce((sum, child) => sum + child.text.length, 0)) return true
      return substitutions.length ? canonical(node) : false
    }
    case 'unary_expression':
      if (operator(node) === 'void') return false
      if (operator(node) === '!') return not(fold(node.childForFieldName('argument')!))
      break
    case 'binary_expression': {
      const op = operator(node)
      if (op !== '&&' && op !== '||') break
      return logical(op, fold(node.childForFieldName('left')!), fold(node.childForFieldName('right')!))
    }
    case 'ternary_expression': {
      const condition = fold(node.childForFieldName('condition')!)
      const yes = fold(node.childForFieldName('consequence')!)
      const no = fold(node.childForFieldName('alternative')!)
      if (typeof condition === 'boolean') return condition ? yes : no
      if (typeof yes === 'boolean' && typeof no === 'boolean') {
        return yes === no ? yes : yes ? condition : not(condition)
      }
      const text = (value: Truth) => typeof value === 'boolean' ? String(value) : wrap(value)
      return { text: `${wrap(condition)} ? ${text(yes)} : ${text(no)}`, op: '?' }
    }
  }
  return canonical(node)
}

/** Canonical source text. Expressions nested too deeply to walk keep their original text. */
export function render(source: Node): Shape {
  const node = bare(source)
  return tooDeep(node) ? { text: node.text } : canonical(node)
}

export function truth(source: Node): Truth {
  const node = bare(source)
  return tooDeep(node) ? { text: node.text } : fold(node)
}
