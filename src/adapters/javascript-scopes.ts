import type { Node, Tree } from 'web-tree-sitter'
import { bare } from './javascript-conditions.js'
import { children } from './syntax.js'

/** Each name a scope introduces, with the node that introduces it. */
type Bindings = ReadonlyMap<string, Node>

export const isFunction = (node: Node) =>
  /^(?:arrow_function|function_expression|generator_function|(?:generator_)?function_declaration|method_definition)$/.test(node.type)
export const same = (a: Node | null | undefined, b: Node) => a?.id === b.id
export const parameters = (fn: Node) => children(fn.childForFieldName('parameters'))

/** Computes a value once per node, for as long as its tree is in use. */
function memoize<T>(compute: (node: Node) => T) {
  const trees = new WeakMap<Tree, Map<number, T>>()
  return (node: Node): T => {
    let known = trees.get(node.tree)
    if (!known) trees.set(node.tree, known = new Map())
    if (!known.has(node.id)) known.set(node.id, compute(node))
    return known.get(node.id)!
  }
}

/** The names a binding pattern introduces. Default values and types introduce none. */
function names(pattern: Node | null) {
  const found: string[] = []
  const pending = [pattern]
  while (pending.length) {
    const node = pending.pop()
    switch (node?.type) {
      case 'identifier': case 'type_identifier': case 'shorthand_property_identifier_pattern':
        found.push(node.text)
        break
      case 'assignment_pattern': case 'object_assignment_pattern': pending.push(node.childForFieldName('left')); break
      case 'required_parameter': case 'optional_parameter': pending.push(node.childForFieldName('pattern')); break
      case 'pair_pattern': pending.push(node.childForFieldName('value')); break
      case 'array_pattern': case 'object_pattern': case 'rest_pattern':
        for (const child of children(node)) pending.push(child)
    }
  }
  return found
}

/** Later `var` initializers win over earlier ones and over functions. A bare `var x` changes nothing. */
function add(target: Map<string, Node>, name: string, source: Node) {
  if (!target.has(name) || source.childForFieldName('value')) target.set(name, source)
}

function bind(target: Map<string, Node>, pattern: Node | null, source = pattern) {
  for (const name of names(pattern)) if (source) add(target, name, source)
}

function declare(target: Map<string, Node>, statement: Node | null) {
  const node = statement?.type === 'export_statement' ? statement.childForFieldName('declaration') : statement
  if (!node) return
  if (/^(?:lexical|variable)_declaration$/.test(node.type)) {
    for (const item of children(node)) bind(target, item.childForFieldName('name'), item)
  } else if (/^(?:(?:generator_)?function|class)_declaration$/.test(node.type)) {
    bind(target, node.childForFieldName('name'), node)
  }
}

function enclosingFunction(node: Node): Node | null {
  let parent = node.parent
  while (parent && !isFunction(parent)) parent = parent.parent
  return parent
}

/** Modules and strict scripts keep a function declared in a block inside that block. */
const strict = memoize(root => children(root).some((node, i) => /^(?:import|export)_statement$/.test(node.type)
  || (i === 0 && /^['"]use strict['"];?$/.test(node.text))))

/** Names hoisted to a function or program from any depth, outside nested functions. */
export const hoisted = memoize((scope): Bindings => {
  const result = new Map<string, Node>()
  const types = ['variable_declaration', 'for_in_statement']
  if (!strict(scope.tree.rootNode)) types.push('function_declaration')
  const own = new Set([scope.childForFieldName('parameter'), ...parameters(scope)].flatMap(names))
  for (const node of scope.descendantsOfType(types)) {
    const owner = enclosingFunction(node)
    if (owner ? !same(owner, scope) : scope.type !== 'program') continue
    if (node.type === 'variable_declaration') declare(result, node)
    else if (node.type === 'for_in_statement') {
      if (node.childForFieldName('kind')?.text === 'var') bind(result, node.childForFieldName('left'))
    } else if (!node.text.startsWith('async') && !own.has(node.childForFieldName('name')?.text ?? '')) declare(result, node)
  }
  return result
})

/** The names a node introduces itself, if it is a scope. */
export const bindings = memoize((scope): Bindings => {
  const result = new Map<string, Node>()
  const field = (key: string) => scope.childForFieldName(key)
  switch (scope.type) {
    case 'program': case 'statement_block':
      for (const child of children(scope)) declare(result, child)
      break
    case 'switch_body':
      for (const child of children(scope).flatMap(children)) declare(result, child)
      break
    case 'for_statement': declare(result, field('initializer')); break
    case 'for_in_statement': if (field('kind')) bind(result, field('left')); break
    case 'catch_clause': bind(result, field('parameter'))
  }
  if (isFunction(scope)) {
    for (const item of [field('parameter'), ...parameters(scope)]) bind(result, item)
    if (/^(?:function_expression|generator_function)$/.test(scope.type) && !result.has(field('name')?.text ?? '')) {
      bind(result, field('name'))
    }
  }
  if (isFunction(scope) || scope.type === 'program') {
    for (const [name, node] of hoisted(scope)) add(result, name, node)
  }
  return result
})

const imported = memoize((root): ReadonlySet<string> => new Set(root.descendantsOfType('import_statement')
  .flatMap(statement => statement.descendantsOfType('identifier').map(node => node.text))))

const globals = /^(?:test|it|describe|suite|xit|xtest|fit|xdescribe|fdescribe|jest|vi|vitest|require)$/

/** The local declaration a name refers to, or null when it is an import or a global. */
function declaration(identifier: Node) {
  for (let scope = identifier.parent; scope; scope = scope.parent) {
    const source = bindings(scope).get(identifier.text)
    if (source) return source
  }
  return null
}

/** A statically known property name. `[skip]` depends on a variable, unlike `skip` and `['skip']`. */
export function key(node: Node | null | undefined): string | undefined {
  if (node?.type === 'computed_property_name') node = children(node)[0]
  if (node?.type === 'string') return node.text.slice(1, -1)
  return node?.type === 'property_identifier' ? node.text : undefined
}

/** The value found by following `path` from an expression. */
interface Source { node: Node; path: readonly string[] }

/** Array items by index, counting holes. Items after a spread have no known index. */
function items(array: Node) {
  const found = new Map<string, Node>()
  let index = 0
  for (const child of array.children) {
    if (child.type === ',') index++
    else if (child.type === 'spread_element' || child.type === 'rest_pattern') break
    else if (child.isNamed && child.type !== 'comment') found.set(String(index), child)
  }
  return found
}

/** Where a destructuring pattern takes a name from, including default values. */
function destructured(pattern: Node, name: string, value: Node): Source[] {
  const found: Source[] = []
  const pending: { node: Node | null; from: Source[] }[] = [{ node: pattern, from: [{ node: value, path: [] }] }]
  const at = (from: Source[], property: string) => from.map(({ node, path }) => ({ node, path: [...path, property] }))
  while (pending.length) {
    const { node, from } = pending.pop()!
    switch (node?.type) {
      case 'identifier':
        if (node.text === name) found.push(...from)
        break
      case 'shorthand_property_identifier_pattern':
        if (node.text === name) found.push(...at(from, name))
        break
      case 'pair_pattern': {
        const property = key(node.childForFieldName('key'))
        if (property !== undefined) pending.push({ node: node.childForFieldName('value'), from: at(from, property) })
        break
      }
      case 'object_assignment_pattern': {
        // `{ test = fallback }`. The fallback is the value itself, not an object holding it.
        const left = node.childForFieldName('left')
        if (left?.text === name) found.push(...at(from, name), { node: node.childForFieldName('right')!, path: [] })
        break
      }
      case 'assignment_pattern':
        pending.push({ node: node.childForFieldName('left'), from: [...from, { node: node.childForFieldName('right')!, path: [] }] })
        break
      case 'rest_pattern': pending.push({ node: children(node)[0] ?? null, from }); break
      case 'object_pattern': for (const child of children(node)) pending.push({ node: child, from }); break
      case 'array_pattern': for (const [index, child] of items(node)) pending.push({ node: child, from: at(from, index) })
    }
  }
  return found
}

/** The value of a property of an object literal, or the spreads that may hold it. */
function member(object: Node, [name, ...rest]: readonly string[]): Source[] {
  const found: Source[] = []
  if (name === undefined) return found
  for (const item of children(object).reverse()) {
    if (item.type === 'spread_element') {
      const node = children(item)[0]
      if (node) found.push({ node, path: [name, ...rest] })
    } else if (item.type === 'shorthand_property_identifier') {
      if (item.text === name) return [...found, { node: item, path: rest }]
    } else if (key(item.childForFieldName('key') ?? item.childForFieldName('name')) === name) {
      const node = item.childForFieldName('value')
      return node ? [...found, { node, path: rest }] : found
    }
  }
  return found
}

/** One step towards the origin of a value. `true` means that it is a framework. */
function origin({ node, path }: Source): true | Source[] {
  const field = (name: string) => node.childForFieldName(name)
  const follow = (next: Node | null, to = path) => next ? [{ node: next, path: to }] : []
  switch (node.type) {
    case 'import': return true
    case 'identifier': case 'shorthand_property_identifier': {
      const source = declaration(node)
      if (!source) {
        const name = /^(?:globalThis|global|window)$/.test(node.text) ? path[0] ?? '' : node.text
        return globals.test(name) || imported(node.tree.rootNode).has(node.text) || []
      }
      const value = source.type === 'variable_declarator' && source.childForFieldName('value')
      return value ? destructured(source.childForFieldName('name')!, node.text, value)
        .map(from => ({ node: from.node, path: [...from.path, ...path] })) : []
    }
    case 'member_expression': case 'subscript_expression': {
      const index = field('index')
      const property = index?.type === 'number' ? index.text : key(field('property') ?? index)
      return property === undefined ? [] : follow(field('object'), [property, ...path])
    }
    case 'object': return member(node, path)
    case 'array': return follow(items(node).get(path[0] ?? '') ?? null, path.slice(1))
    // What a framework function returns, as in `base.extend({})`, counts as part of it.
    case 'call_expression': return follow(field('function'), [])
    case 'new_expression': return follow(field('constructor'), [])
    case 'await_expression': return follow(children(node)[0] ?? null)
    case 'assignment_expression': return follow(field('right'))
    case 'ternary_expression': return [...follow(field('consequence')), ...follow(field('alternative'))]
    case 'binary_expression':
      return /^(?:&&|\|\||\?\?)$/.test(field('operator')?.text ?? '') ? [...follow(field('left')), ...follow(field('right'))] : []
    default: return []
  }
}

/** Cyclic declarations can lengthen a path forever. Real code stays far below these limits. */
const maxPath = 20
const maxSteps = 20_000

/**
 * Whether a name can come from a test framework: an import, a global, or a variable
 * holding one, such as `base.extend({})` or `require('node:test').test`.
 * Parameters, functions, and other local values are not traced to one.
 */
export function fromFramework(identifier: Node): boolean {
  if (!declaration(identifier)) return true
  const pending: Source[] = [{ node: identifier, path: [] }]
  const visited = new Set<string>()
  while (pending.length && visited.size < maxSteps) {
    const { node: wrapped, path } = pending.pop()!
    const node = bare(wrapped)
    const id = JSON.stringify([node.id, path])
    if (path.length > maxPath || visited.has(id)) continue
    visited.add(id)
    const next = origin({ node, path })
    if (next === true) return true
    pending.push(...next)
  }
  return false
}
