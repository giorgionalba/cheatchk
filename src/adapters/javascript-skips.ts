import type { Node } from 'web-tree-sitter'
import type { Expression, Modifier } from '../types.js'
import { and, bare, not, render, truth, type Truth } from './javascript-conditions.js'
import { bindings, hoisted, isFunction, key, parameters, same } from './javascript-scopes.js'
import { children, fragment } from './syntax.js'

export interface Skip { modifier: Modifier & ('skip' | 'skipIf'); condition?: Expression }

function skip(node: Node, when: Truth): Skip[] {
  if (typeof when === 'boolean') return when ? [{ modifier: 'skip' }] : []
  return [{ modifier: 'skipIf', condition: { ...fragment(node), normalized: when.text } }]
}

/** A `skipIf(...)` or `runIf(...)` call. The condition says when the test is skipped. */
export function calledSkip(argument: Node, method: 'skipIf' | 'runIf'): Skip {
  const value = truth(argument)
  const [found] = skip(argument, method === 'runIf' ? not(value) : value)
  return found ?? { modifier: 'skipIf', condition: { ...fragment(argument), normalized: 'false' } }
}

export function property(object: Node, name: string): Node | undefined {
  return children(object).reverse().flatMap(member => {
    if (member.type === 'shorthand_property_identifier') return member.text === name ? [member] : []
    const value = member.type === 'pair' && key(member.childForFieldName('key')) === name
      && member.childForFieldName('value')
    return value ? [value] : []
  })[0]
}

/** `test(name, { skip }, fn)`. Only object literals passed directly to the registration count. */
/** Identifies an unnamed options-first test. Its skip state must not change its identity. */
export function optionsLabel(options: Node) {
  const members = children(options).filter(member =>
    member.text !== 'skip' && key(member.childForFieldName('key')) !== 'skip')
  return `{${members.map(member => render(member).text).join(', ')}}`
}

export function optionSkips(args: readonly Node[]): Skip[] {
  return args.filter(arg => arg.type === 'object').flatMap(options => {
    const value = property(options, 'skip')
    return value ? skip(value, truth(value)) : []
  })
}

/** Whether `a?.b(...)` or `a?.(...)` can stop before evaluating its arguments. */
function shortCircuits(node: Node | null): boolean {
  for (; node; node = node.childForFieldName('object') ?? node.childForFieldName('function')) {
    if (node.children.some(child => child.type === 'optional_chain' || child.type === '?.')) return true
  }
  return false
}

/** An earlier `return` in the same block means the rest does not always run. */
function earlierReturns(block: Node, child: Node): Truth {
  let when: Truth = true
  for (const statement of children(block)) {
    if (statement.startIndex >= child.startIndex) break
    const returns = statement.descendantsOfType('return_statement').some(node => {
      let parent = node.parent
      while (parent && !same(parent, block) && !isFunction(parent)) parent = parent.parent
      return same(parent, block)
    })
    if (!returns) continue
    const consequence = statement.type === 'if_statement' && !statement.childForFieldName('alternative')
      && statement.childForFieldName('consequence')
    const last = consequence && (consequence.type === 'statement_block' ? children(consequence).at(-1) : consequence)
    when = and(when, last && last.type === 'return_statement'
      ? not(truth(statement.childForFieldName('condition')!)) : { text: 'after a return' })
  }
  return when
}

/** What must hold for `child` to run once its parent runs. */
function guard(parent: Node, child: Node): Truth {
  const field = (name: string) => parent.childForFieldName(name)
  const is = (name: string) => same(field(name), child)
  switch (parent.type) {
    case 'if_statement': case 'ternary_expression':
      if (is('consequence')) return truth(field('condition')!)
      return is('alternative') ? not(truth(field('condition')!)) : true
    case 'statement_block': return earlierReturns(parent, child)
    case 'assignment_pattern': case 'object_assignment_pattern':
      return is('right') ? { text: 'default value' } : true
    case 'call_expression': return is('arguments') && shortCircuits(parent) ? { text: 'optional chain' } : true
    case 'subscript_expression': return is('index') && shortCircuits(parent) ? { text: 'optional chain' } : true
    case 'field_definition': case 'public_field_definition': return { text: 'class field' }
    case 'binary_expression': case 'augmented_assignment_expression': {
      if (!is('right')) return true
      const left = field('left')!
      // `a &&= b` evaluates `b` under the same condition as `a && b`.
      const op = field('operator')?.text.replace(/^(&&|\|\||\?\?)=$/, '$1')
      if (op === '&&') return truth(left)
      if (op === '||') return not(truth(left))
      return op === '??' ? { text: render(left).text + ' ?? skip', op } : true
    }
    case 'while_statement': return is('body') ? truth(field('condition')!) : true
    // The body runs at least once, so the condition must not fold to false.
    case 'do_statement': return is('body') ? { text: 'do while ' + render(field('condition')!).text } : true
    case 'for_statement': case 'for_in_statement': {
      if (is('increment')) return { text: 'loop' }
      if (!is('body')) return true
      const header = parent.children.filter(node => node.type !== 'comment' && node.startIndex < child.startIndex)
      return { text: header.map(node => render(node).text).join(' ') }
    }
    case 'switch_case': case 'switch_default': {
      const value = field('value')
      if (value && same(value, child)) return true
      const subject = render(parent.parent!.parent!.childForFieldName('value')!).text
      return { text: `switch (${subject}) ${value ? 'case ' + render(value).text : 'default'}` }
    }
    case 'catch_clause': return { text: 'catch' }
  }
  return isFunction(parent) ? { text: 'nested function' } : true
}

/** `t.skip()` where `t` is the callback's own first parameter. */
export function contextSkips(callback: Node, conditional: boolean): Skip[] {
  const single = callback.childForFieldName('parameter')
  const first = single ?? parameters(callback)[0]
  const parameter = first?.type === 'required_parameter' ? first.childForFieldName('pattern') : first
  if (parameter?.type !== 'identifier' || hoisted(callback).has(parameter.text)) return []
  const name = parameter.text
  const body = callback.childForFieldName('body')
  return (body?.descendantsOfType('call_expression') ?? []).flatMap(call => {
    const called = call.childForFieldName('function')
    const fn = called && bare(called)
    const method = fn?.type === 'member_expression' ? fn.childForFieldName('property')
      : fn?.type === 'subscript_expression' ? fn.childForFieldName('index') : null
    const receiver = method && fn!.childForFieldName('object')
    if (key(method) !== 'skip' || !receiver || bare(receiver).type !== 'identifier' || bare(receiver).text !== name) return []
    let when: Truth = true
    for (let child = call, parent = call.parent; parent && !same(callback, child); child = parent, parent = parent.parent) {
      if (same(callback, parent)) break
      if (bindings(parent).has(name)) return []
      when = and(guard(parent, child), when)
    }
    const argument = children(call.childForFieldName('arguments'))[0]
    if (conditional && argument) when = and(when, truth(argument))
    return skip(call, when)
  })
}
