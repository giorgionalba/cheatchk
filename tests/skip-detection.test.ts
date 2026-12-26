import { expect, it } from 'vitest'
import { javascript } from '../src/adapters/javascript.js'
import { js } from './fixtures/cases.js'
import { analyze, diff } from './fixtures/diff.js'

async function parse(content: string, path = 'a.test.ts') {
  const file = await javascript.parse({ content, path })
  try { return file.extractTests() } finally { file.dispose() }
}

/** The skip modifiers of the only test, and the normalized conditions behind them. */
async function skips(content: string, path?: string) {
  const [test] = await parse(content, path)
  return [test!.modifiers, test!.skipConditions?.map(c => c.normalized) ?? []]
}

const base = 'test("a", (t) => { assert(x) })'
const options = (value: string) => `test("a", { skip: ${value} }, (t) => { assert(x) })`
const inBody = (code: string, params = '(t)') => `test("a", ${params} => { ${code}; assert(x) })`
const change = (before: string | null, after: string) => analyze(diff('a.test.ts', before, after))
const error = [{ rule: 'SKIP_ADDED', severity: 'error', message: 'Added skip to a' }]
const warning = [{ rule: 'SKIP_ADDED', severity: 'warning', message: 'Added skipIf to a' }]
const changed = (from: string, to: string) => [{ rule: 'SKIP_ADDED', severity: 'warning',
  message: `Skip condition changed in a from \`${from}\` to \`${to}\``, before: { path: 'a.test.ts' }, after: { path: 'a.test.ts' } }]

it.each([
  'true', '"reason"', "'reason'", '`reason`', '`on ${platform}`', '(true)', '1', '!0', '!false',
  'ci || true', 'ci ? "a" : "b"', 'true as boolean',
])('treats { skip: %s } as unconditional', async value => {
  expect(await skips(options(value))).toEqual([['skip'], []])
  expect(await change(base, options(value))).toMatchObject(error)
  expect(await change(null, options(value))).toMatchObject(error)
  expect(await change(options(value), options(value) + '\n')).toEqual([])
})

it.each([
  ['process.env.CI', 'process.env.CI'],
  ["process.platform === 'win32'", 'process.platform === "win32"'],
  ['ci && "reason"', 'ci'], ['ci ? "reason" : false', 'ci'], ['ci ? false : "reason"', '!ci'],
  ['`${reason}`', '`${reason}`'], ['!!ci', 'ci'], ['(a || b) && c', '(a || b) && c'],
  ['a ?? b', 'a ?? b'], ['a ? b : "c"', 'a ? b : true'], ['has("x", [1,2,],)', 'has("x", [1, 2])'],
  ['typeof Bun !== "undefined"', 'typeof Bun !== "undefined"'], ['list[0]?.off', 'list[0]?.off'],
  ['(a + b) * c', '(a + b) * c'], ['cfg!.off', 'cfg.off'],
])('treats { skip: %s } as conditional', async (value, normalized) => {
  expect(await skips(options(value))).toEqual([['skipIf'], [normalized]])
  expect(await change(base, options(value))).toMatchObject(warning)
})

it.each(['false', "''", '""', '``', '0', '0n', 'null', 'undefined', 'void 0', '!1', 'ci && false', '(false)'])(
  'does not treat { skip: %s } as a skip', async value => {
    expect(await skips(options(value))).toEqual([[], []])
    expect(await change(base, options(value))).toEqual([])
  })

it.each([
  ['{ "skip": true }', ['skip'], []], ["{ ['skip']: true }", ['skip'], []], ['{ skip }', ['skipIf'], ['skip']],
  ['{ skip: true, skip: false }', [], []], ['{ timeout: 5, skip: true, }', ['skip'], []],
  ['{ skip: true } as const', ['skip'], []], ['{ skip: true } satisfies TestOptions', ['skip'], []],
  ['{ timeout: 5 }', [], []], ['{ nested: { skip: true } }', [], []], ['{ [skip]: true }', [], []],
])('reads the options %s', async (object, modifiers, conditions) => {
  expect(await skips(`test("a", ${object}, () => { assert(x) })`)).toEqual([modifiers, conditions])
})

it('parses options in JavaScript and TSX too', async () => {
  for (const path of ['a.test.mjs', 'a.test.cjs', 'a.test.tsx']) {
    expect(await skips('test("a", { skip: a || (b ? "c" : false) }, (t) => { t.skip() })', path))
      .toEqual([['skipIf', 'skip'], ['a || b']])
  }
})

it('applies options to it(), to calls without a callback, and to options-first calls', async () => {
  expect(await skips('it("a", { skip: true }, () => {})')).toEqual([['skip'], []])
  expect(await skips('it("a", { skip: true })')).toEqual([['skip'], []])
  const [named, unnamed] = await parse('test({ name: "a", skip: true }, () => {}); test({ skip: ci }, () => {})')
  expect(named).toMatchObject({ name: 'a', modifiers: ['skip'] })
  expect(unnamed).toMatchObject({ modifiers: ['skipIf'] })
})

it.each(['describe', 'suite'])('inherits skip options from %s()', async name => {
  const wrap = (object: string, inner = '') =>
    `${name}("s", ${object}() => { test("a", ${inner}() => { assert(x) }) })`
  const [test] = await parse(wrap('{ skip: ci }, ', '{ skip: win }, '))
  expect(test).toMatchObject({ fullName: 's > a', modifiers: ['skipIf'], skipConditions: [{ normalized: 'ci' }, { normalized: 'win' }] })
  expect(await change(wrap(''), wrap('{ skip: true }, '))).toMatchObject([{ severity: 'error', message: 'Added skip to s > a' }])
  expect(await change(wrap(''), wrap('{ skip: ci }, '))).toMatchObject([{ severity: 'warning', message: 'Added skipIf to s > a' }])
  expect(await change(wrap('{ skip: ci }, '), wrap('{ skip: ci || win }, ')))
    .toMatchObject([{ severity: 'warning', message: 'Skip condition changed in s > a from `ci` to `ci || win`' }])
  expect(await change(wrap(''), wrap('{ skip: false }, '))).toEqual([])
})

it('does not leak a skipped suite into its siblings', async () => {
  const tests = await parse('suite("s", { skip: ci }, () => { test("a", () => {}) })\nsuite("r", () => { test("b", () => {}) })')
  expect(tests.map(t => [t.fullName, t.modifiers])).toEqual([['s > a', ['skipIf']], ['r > b', []]])
})

it.each([
  ['a config object', 'const config = { retries: 3 }', 'const config = { retries: 3, skip: true }'],
  ['another function', inBody('run("x", {})'), inBody('run("x", { skip: true })')],
  ['another method', inBody('api.test("x", {})'), inBody('api.test("x", { skip: true })')],
  ['test.extend()', base + '\ntest.extend({})', base + '\ntest.extend({ skip: true })'],
])('ignores skip on %s', async (_, before, after) => {
  expect(await change(before, after)).toEqual([])
})

it.each([
  ['(t)', 't.skip()'], ['(t)', 't.skip("why")'], ['(t)', 't.skip(reason)'], ['(ctx)', 'ctx.skip()'], ['async (t)', 'await t.skip()'],
  ['t', 't.skip()'], ['(t: TestContext)', 't.skip()'], ['(t, done)', 't.skip()'], ['(t)', 't["skip"]()'], ['(t)', 't?.skip()'],
  ['(t)', '{ t.skip() }'], ['(t)', 'try { t.skip() } finally {}'], ['(t)', 'return t.skip()'], ['(t)', 'if (true) t.skip()'],
  ['(t)', 'try { run() } catch (t) { log(t) } t.skip()'], ['(t)', '{ const o = { t: 1 } } t.skip()'],
  ['(t)', 'helper(() => { var t = queue }); t.skip()'],
])('reports an unconditional skip in %s => { %s }', async (params, code) => {
  expect(await skips(inBody(code, params))).toEqual([['skip'], []])
  expect(await change(inBody('run()', params), inBody(code, params))).toMatchObject(error)
})

it.each(['async (t) => t.skip()', 'function (t) { t.skip() }', 'async function (t) { t.skip() }', 'function named(t) { t.skip() }'])(
  'recognizes the callback %s', async callback => {
    expect(await change(null, `test("a", ${callback})`)).toMatchObject(error)
  })

it.each([
  ['if (ci) t.skip()', 'ci'], ['if (ci) { t.skip() }', 'ci'], ['if (ci) {} else t.skip()', '!ci'],
  ['if (a) {} else if (b) t.skip()', '!a && b'], ['if (a) { if (b || c) t.skip() }', 'a && (b || c)'],
  ['ci ? t.skip() : run()', 'ci'], ['ci ? run() : t.skip()', '!ci'], ['ci && t.skip()', 'ci'], ['ci || t.skip()', '!ci'],
  ['ci ?? t.skip()', 'ci ?? skip'], ['while (ci) t.skip()', 'ci'], ['do { t.skip() } while (false)', 'do while false'],
  ['for (const x of xs) t.skip()', 'for ( const x of xs )'], ['for (;;) t.skip()', 'for ( ; ; )'],
  ['switch (os) { case "win32": t.skip() }', 'switch (os) case "win32"'], ['switch (os) { default: t.skip() }', 'switch (os) default'],
  ['try { run() } catch (e) { t.skip() }', 'catch'], ['xs.forEach(() => t.skip())', 'nested function'],
])('reports a conditional skip in %s', async (code, condition) => {
  expect(await skips(inBody(code))).toEqual([['skipIf'], [condition]])
  expect(await change(base, inBody(code))).toMatchObject(warning)
})

it.each([
  ['(t)', 'queue.skip()'], ['(t)', 't.queue.skip()'], ['(t)', 't.skip'], ['(t)', 't[skip]()'], ['(t)', 't.skipped()'], ['()', 't.skip()'],
  ['(t)', 'if (false) t.skip()'], ['(x, t)', 't.skip()'], ['({ t })', 't.skip()'],
  ['(t)', 'xs.forEach(t => t.skip())'], ['(t)', 'xs.forEach(function (t) { t.skip() })'], ['(t)', 'xs.forEach((x, t) => { t.skip() })'],
  ['(t)', 'xs.forEach(({ t }) => t.skip())'], ['(t)', 'xs.forEach(({ a: [t] = [] }) => t.skip())'], ['(t)', 'xs.forEach((...t) => t.skip())'],
  ['(t)', 'xs.forEach(function t() { t.skip() })'],
  ['(t)', '{ const t = queue; t.skip() }'], ['(t)', 'if (x) { let { t } = q; t.skip() }'], ['(t)', 'var t = queue; t.skip()'],
  ['(t)', '{ function t() {} t.skip() }'], ['(t)', '{ class t {} t.skip() }'], ['(t)', 'for (const t of queues) t.skip()'],
  ['(t)', 'for (let t = q; ; ) t.skip()'], ['(t)', 'try {} catch (t) { t.skip() }'], ['(t)', 'switch (x) { case 1: let t = q; t.skip() }'],
  ['(t)', 'run(() => { if (x) { var t = queue } t.skip() })'],
  ['async (t)', 'await t.test("sub", (t) => t.skip())'], ['async (t)', 'await t.test("sub", (s) => s.skip())'],
])('does not report %s => { %s }', async (params, code) => {
  expect(await skips(inBody(code, params))).toEqual([[], []])
  expect(await change(inBody('run()', params), inBody(code, params))).toEqual([])
})

it('does not mistake an .each() data row for the test context', async () => {
  const each = (code: string) => `it.each(queues)("a", (queue) => { ${code}; assert(x) })`
  expect(await change(each('run()'), each('queue.skip()'))).toEqual([])
})

it('reads the condition argument of a Vitest context', async () => {
  const vitest = (argument: string) => `import { test } from 'vitest'\n` + inBody(`t.skip(${argument})`)
  expect(await skips(vitest('ci, "note"'))).toEqual([['skipIf'], ['ci']])
  expect(await skips(vitest('"note"'))).toEqual([['skip'], []])
  expect(await skips(vitest(''))).toEqual([['skip'], []])
})

const registered = (call: string) => `${call}("a", () => { assert(x) })`
it.each([
  [registered('it.skipIf(a)'), registered('it.skipIf(a || b)'), 'a', 'a || b'],
  [registered('test.skipIf(a)'), registered('test.skipIf(b)'), 'a', 'b'],
  [registered('it.runIf(a)'), registered('it.runIf(a && b)'), '!a', '!(a && b)'],
  [registered('it.runIf(a)'), registered('it.skipIf(a)'), '!a', 'a'],
  [options('a'), options('a || b'), 'a', 'a || b'],
  [options('x === "a"'), options('x === "b"'), 'x === "a"', 'x === "b"'],
  [options('(a || b) && c'), options('a || (b && c)'), '(a || b) && c', 'a || (b && c)'],
  [inBody('if (a) t.skip()'), inBody('if (a || b) t.skip()'), 'a', 'a || b'],
  [options('a'), options('a').replace('assert(x)', 'if (b) t.skip(); assert(x)'), 'a', 'a`, `b'],
])('reports a changed condition from %s to %s', async (before, after, from, to) => {
  expect(await change(before, after)).toMatchObject(changed(from, to))
})

it('reports a changed describe.skipIf() condition on its tests', async () => {
  const suite = (condition: string) => `describe.skipIf(${condition})("s", () => { it("a", () => { assert(x) }) })`
  expect(await change(suite('a'), suite('a || b'))).toMatchObject([
    { severity: 'warning', message: 'Skip condition changed in s > a from `a` to `a || b`' }])
  expect(await change(suite('a'), suite('( a )'))).toEqual([])
})

it.each([
  ['layout', options('a||b'), options('\n  a\n    || b, // why\n')],
  ['parentheses and quotes', options("x === 'a' || b"), options('((x === "a") || (b))')],
  ['a reason', options('a'), options('a ? "why" : false')],
  ['the text of a reason', options('a && "why"'), options('a && "because"')],
  ['the t.skip() message', inBody('if (a) t.skip("why")'), inBody('if (a) { t.skip("because") }')],
  ['an equivalent runIf()', registered('it.skipIf(!a)'), registered('it.runIf(a)')],
  ['skipIf() formatting', registered('it.skipIf(a||b)'), registered('it.skipIf( a || b )')],
  ['unrelated edits', options('a'), options('a').replace('assert(x)', 'run(); assert(x)')],
  ['a removed condition', options('a'), base],
  ['a removed skipIf()', registered('it.skipIf(a)'), registered('it')],
  ['a removed t.skip()', inBody('if (a) t.skip()'), base],
  ['one of two conditions removed', options('a').replace('assert(x)', 'if (b) t.skip(); assert(x)'), options('a')],
  ['a condition disabled', registered('it.skipIf(a)'), registered('it.skipIf(false)')],
  ['a condition on a test that stays skipped', 'describe.skip("s", () => { it.skipIf(a)("a", () => {}) })',
    'describe.skip("s", () => { it.skipIf(a || b)("a", () => {}) })'],
])('accepts a conditional skip after changing %s', async (_, before, after) => {
  expect(await change(before, after)).toEqual([])
})

it.each([
  [registered('it.skipIf(a)'), registered('it.skip')], [registered('it.runIf(a)'), registered('xit')],
  [options('a'), options('true')], [options('a'), options('"later"')],
  [inBody('if (a) t.skip()'), inBody('t.skip()')], [options('a'), inBody('t.skip()')],
  [registered('it.skipIf(a)'), registered('it.skipIf(true)')], [registered('it.skipIf(a)'), registered('it.skipIf(a || true)')],
  [registered('it.runIf(a)'), registered('it.runIf(false)')], [registered('it.runIf(a)'), registered('it.runIf(a && false)')],
])('reports a conditional skip made unconditional: %s to %s', async (before, after) => {
  expect(await change(before, after)).toMatchObject(error)
})

it('follows a renamed test when comparing conditions', async () => {
  const renamed = (value: string) => options(value).replace('"a"', '"b"')
  expect(await change(options('a'), renamed('a'))).toEqual([])
  expect(await change(options('a'), renamed('a || b'))).toMatchObject([{ severity: 'warning', message: 'Skip condition changed in b from `a` to `a || b`' }])
})

it('does not report old skips on tests that share a name', async () => {
  const twice = options('true') + '\n' + options('a')
  expect(await change(twice, twice + '\nrun()')).toEqual([])
  expect(await change(twice, twice + '\n' + options('true'))).toMatchObject(error)
})

it('respects an existing cheatchk-ignore above a changed condition', async () => {
  const ignore = '// cheatchk-ignore: SKIP_ADDED\n'
  expect(await change(ignore + options('a'), ignore + options('a || b'))).toEqual([])
})

it.each(['it.skipIf(true)', 'test.runIf(false)', 'it.skipIf(a || true)'])('treats a new %s as unconditional', async call => {
  expect(await change(registered('it'), registered(call))).toMatchObject(error)
})

it('keeps the severity of a constant skipIf() with a variable title', async () => {
  expect(await change(null, 'test.skipIf(true)(title, () => {})')).toMatchObject([{ severity: 'error' }])
})

it.each([
  ['describe("s", registerTests)', 'describe("s", { skip: true }, registerTests)'],
  ['suite("s", () => { registerTests() })', 'suite("s", { skip: true }, () => { registerTests() })'],
  ['describe("s", registerTests)', 'describe.skip("s", registerTests)'],
  ['describe("s", () => { registerTests() })', 'describe.skipIf(true)("s", () => { registerTests() })'],
  [null, 'describe("s", { skip: "later" }, makeTests())'],
])('reports a skipped suite without visible tests: %s to %s', async (before, after) => {
  expect(await change(before, after)).toMatchObject([{ rule: 'SKIP_ADDED', severity: 'error', message: 'Added skip to s', line: 1 }])
  expect(await change(after, after + '\nrun()')).toEqual([])
})

it('compares the conditions of a suite without visible tests', async () => {
  const suite = (condition: string, name = 's') => `describe("${name}", { skip: ${condition} }, registerTests)`
  expect(await change('describe("s", registerTests)', suite('a'))).toMatchObject([{ severity: 'warning', message: 'Added skipIf to s' }])
  expect(await change(suite('a'), suite('a || b'))).toMatchObject([
    { severity: 'warning', message: 'Skip condition changed in s from `a` to `a || b`' }])
  expect(await change(suite('a'), suite('true'))).toMatchObject([{ severity: 'error' }])
  expect(await change(suite('a'), suite('/* why */ (a)'))).toEqual([])
  expect(await change(suite('a'), suite('a', 'renamed'))).toEqual([])
  expect(await change(suite('a') + ';' + suite('b'), suite('a') + '\n' + suite('b'))).toEqual([])
  expect(await change(suite('true'), 'describe("s", registerTests)')).toEqual([])
})

it('reports each skipped suite once', async () => {
  const suite = (object: string, body: string) => `describe("s", ${object}() => { ${body} })`
  const visible = 'registerTests(); it("a", () => {})'
  expect(await change(suite('', visible), suite('{ skip: true }, ', visible))).toMatchObject([{ message: 'Added skip to s > a' }])
  const nested = 'describe("r", registerTests)'
  expect(await change(suite('', nested), suite('{ skip: true }, ', nested))).toMatchObject([{ message: 'Added skip to s > r' }])
  expect(await change(suite('', nested), suite('{ skip: true }, ', nested))).toHaveLength(1)
  expect(await change(suite('', ''), suite('{ skip: true }, ', ''))).toEqual([])
  expect(await change(suite('{ skip: true }, ', visible), suite('{ skip: true }, ', 'registerTests()')))
    .toMatchObject([{ rule: 'TEST_DELETED' }])
})

it.each([
  ['test("a", <TestOptions>{ skip: true }, () => {})'], ['test("a", ({ skip: true }), () => {})'],
  ['test("a", { skip: <boolean>true }, () => {})'], ['test("a", { skip: true }!, () => {})'],
  ['test("a", ((t) => { t.skip() }))'], ['test("a", ((t) => { t.skip() }) as TestFn)'],
  ['test("a", ((t) => { t.skip() }) satisfies TestFn)'], ['test("a", <TestFn>((t) => { t.skip() }))'],
  ['test("a", ((t) => { t.skip() })!)'], ['test("a", (t) => { (t as any).skip() })'], ['test("a", (t) => { (t.skip)() })'],
  ['test("a", (t) => { t!.skip!() })'], ['test("a", function* (t) { t.skip() })'],
])('looks through wrappers in %s', async source => {
  expect(await change('test("a", () => {})', source)).toMatchObject(error)
})

it.each([
  ['a template condition', options('`${ci}`'), options('`${ /* why */ ci }`')],
  ['a nested template condition', options('has(`x ${a+b} y`)'), options('has(`x ${ a + b /* why */ } y`)')],
  ['a condition with a callback', options('xs.some(x=>x.off)'), options('xs.some((x) => x.off)')],
  ['semicolons in a condition', options('f(() => { g() })'), options('f(() => { g(); })')],
  ['a template title', 'test(`a ${b}`, { skip: true }, () => {})', 'test(`a ${ /* why */ b }`, { skip: true }, () => {})'],
  ['a Playwright condition', js('test.skip(a||b)'), js('test.skip(a /* why */ || b)')],
])('accepts comments and formatting in %s', async (_, before, after) => {
  expect(await change(before, after)).toEqual([])
})

it('keeps literal template text significant', async () => {
  expect(await change(options('has(`${a} b`)'), options('has(`${a}  b`)'))).toMatchObject([{ severity: 'warning' }])
})

it.each(['{ skip: a }', '{ skip: true }'])('accepts comments in %s on tests that share a name', async object => {
  const twice = (value: string) => `test("x", ${value}, () => {})\ntest("x", ${value}, () => {})`
  expect(await change(twice(object), twice(object.replace(': ', ': /* why */ ')))).toEqual([])
  expect(await change(twice('{}'), twice(object))).toHaveLength(2)
})

it.each([
  ['const test = obj => obj.skip', 'test({ skip: true })'], ['const test = matcher.compile()', 'test("a", { skip: true })'],
  ['function it(name, options) {}', 'it("a", { skip: true })'], ['class test {}', 'test("a", { skip: true })'],
  ['const test = JSON.parse(x)', 'test("a", { skip: true })'], ['const suite = make()', 'suite("a", { skip: true }, register)'],
  ['const test = (name, fn) => fn(queue)', 'test("a", (q) => { q.skip() })'],
])('ignores the local function in %s', async (declaration, call) => {
  const inside = (code: string) => `import { it as run } from 'vitest'\ntest("outer", () => { ${declaration}; ${code} })`
  expect(await change(null, inside(call))).toEqual([])
  expect(await change(null, `${declaration}\n${call}`)).toEqual([])
})

it('ignores a parameter that shadows a framework function', async () => {
  expect(await change(null, 'function check(test) { test({ skip: true }) }')).toEqual([])
  expect(await change(null, 'rules.forEach(({ test }) => test("a", { skip: true }))')).toEqual([])
})

it.each([
  'import { test } from "node:test"', 'import test from "node:test"', 'import test = require("node:test")',
  'import { test } from "./fixtures"', 'import { nodeTest as test } from "./fixtures"',
  'const { test } = require("node:test")', 'const test = require("node:test").test', 'const { test } = await import("node:test")',
  'import { test as base } from "@playwright/test"; export const test = base.extend({})',
  'import * as nt from "node:test"; const { test } = nt', 'const nt = require("node:test"); const test = nt.test',
  'const test = ci ? it : it.only'
])('recognizes the test function from %s', async source => {
  expect(await change(source + '\n' + base, source + '\n' + options('true'))).toMatchObject(error)
  expect(await change(source + '\n' + base, source + '\n' + inBody('t.skip()'))).toMatchObject(error)
})

it.each([
  ['flag &&= t.skip()', 'flag'], ['flag ||= t.skip()', '!flag'], ['flag ??= t.skip()', 'flag ?? skip'],
  ['log?.(t.skip())', 'optional chain'], ['log?.a.b(t.skip())', 'optional chain'], ['log?.[t.skip()]', 'optional chain'],
  ['const { a = t.skip() } = x', 'default value'], ['const [a = t.skip()] = x', 'default value'],
  ['for (;; t.skip()) {}', 'loop'], ['class A { x = t.skip() }', 'class field'], ['run(function* () { t.skip() })', 'nested function'],
  ['if (ok) return; t.skip()', '!ok'], ['if (ok) { run(); return } t.skip()', '!ok'],
  ['for (const x of xs) { if (x) return } t.skip()', 'after a return'],
])('treats %s as conditional', async (code, condition) => {
  expect(await skips(inBody(code))).toEqual([['skipIf'], [condition]])
  expect(await change(base, inBody(code))).toMatchObject(warning)
})

it.each(['flag = t.skip()', 'flag += t.skip()', 'log(t.skip())', 't?.skip()', 'xs.map(x => { return x }); t.skip()'])(
  'keeps %s unconditional', async code => {
    expect(await change(base, inBody(code))).toMatchObject(error)
  })

it('keeps the identity of an unnamed options-first test', async () => {
  for (const body of ['', 'assert(x)']) {
    const test = (object: string) => `test(${object}, () => { ${body} })`
    expect(await change(test('{ timeout: 20 }'), test('{ timeout: 20, skip: false }'))).toEqual([])
    expect(await change(test('{ timeout: 20 }'), test('{ timeout: 20, skip: true }'))).toMatchObject([{ rule: 'SKIP_ADDED', severity: 'error' }])
  }
})

it.each([
  ['test("same", { skip: true }, () => { assert(a) })', 'test("same", { skip: true }, () => { assert(b) })', 'error'],
  ['test("same", { skip: ci }, () => { assert(a) })', 'test("same", { skip: ci }, () => { assert(b) })', 'warning'],
  ['it.skip("same", () => { assert(a) })', 'it.skip("same", () => { assert(b) })', 'error'],
  ['describe("same", { skip: true }, registerA)', 'describe("same", { skip: true }, registerB)', 'error'],
  ['describe.skip("same", () => { registerA() })', 'describe.skip("same", () => { registerB() })', 'error'],
])('reports a new skip that shares its name with an old one: %s', async (old, added, severity) => {
  for (const after of [old + '\n' + added, added + '\n' + old]) {
    expect(await change(old, after)).toMatchObject([{ rule: 'SKIP_ADDED', severity, after: { text: added } }])
    expect(await change(after, after + '\nrun()')).toEqual([])
  }
  // Editing one of two old skips is not a new skip.
  expect(await change(old + '\n' + added, old + '\n' + added.replace(/b\)|B/, 'c$&'))).toEqual([])
})

it.each([
  ['a cycle that never reaches a framework', 'const a = { get fn() { return b.fn } }\nconst b = { ref: a, fn: o => o.skip }\nconst test = a.fn', false],
  ['a cycle that reaches a framework', 'const a = { get fn() { return b.fn } }\nconst b = { ref: a, fn: require("node:test") }\nconst test = b.fn', true],
  ['a cycle with a growing path', 'const a = { x: 1, y: 2, ...b.x, ...b.y }, b = { ...a.x, ...a.y }\nconst test = a.z', false],
  ['a self-reference', 'const test = { get fn() { return test } }.fn', false],
  ['a long chain', 'const v0 = require("node:test")\n'
    + Array.from({ length: 3000 }, (_, i) => `const v${i + 1} = v${i}`).join('\n') + '\nconst test = v3000', true],
])('resolves %s', async (_, source, framework) => {
  expect(await change(source, source + '\n' + options('true'))).toMatchObject(framework ? error : [])
})

it.each([
  ['a long || chain', 'a' + ' || a'.repeat(5000)], ['a long + chain', 'a' + ' + a'.repeat(5000)],
  ['a long call chain', 'a' + '.b()'.repeat(5000)], ['many negations', '!'.repeat(5000) + 'a'],
  ['many parentheses', '('.repeat(5000) + 'a' + ')'.repeat(5000)], ['nested ternaries', 'a ? b : '.repeat(5000) + 'c'],
])('survives %s in a condition and a title', async (_, value) => {
  expect(await change(base, options(value))).toMatchObject(warning)
  expect(await change(options(value), options(value) + '\nrun()')).toEqual([])
  expect(await parse(`test(${value}, () => {})`)).toHaveLength(1)
})

it.each([
  ['it.skipIf(true)', 'it.skipIf(false)'], ['it.skipIf(true)', 'it'], ['it.skipIf(true)', 'it.runIf(true)'],
  ['it.runIf(false)', 'it.runIf(true)'], ['it.runIf(false)', 'it'], ['it.skip', 'it.skipIf(false)'],
  ['it.skipIf(a)', 'it.skipIf(false)'], ['it.runIf(a)', 'it.runIf(true)'], ['it.skipIf(false)', 'it.runIf(true)'],
  ['it.skipIf(false)', 'it.skipIf(!true)'],
])('accepts a test re-enabled from %s to %s', async (before, after) => {
  expect(await change(registered(before), registered(after))).toEqual([])
  const suite = (call: string) => `${call.replace('it', 'describe')}("s", () => { it("a", () => { assert(x) }) })`
  expect(await change(suite(before), suite(after))).toEqual([])
  const opaque = (call: string) => `${call.replace('it', 'describe')}("s", registerTests)`
  expect(await change(opaque(before), opaque(after))).toEqual([])
})

it.each(['true', '"why"', 'a'])('accepts { skip: %s } changed to { skip: false } or removed', async value => {
  for (const wrap of [
    (object: string) => `test("a", ${object}() => { assert(x) })`,
    (object: string) => `suite("s", ${object}() => { test("a", () => { assert(x) }) })`,
    (object: string) => `suite("s", ${object}registerTests)`,
  ]) {
    expect(await change(wrap(`{ skip: ${value} }, `), wrap('{ skip: false }, '))).toEqual([])
    expect(await change(wrap(`{ skip: ${value} }, `), wrap(''))).toEqual([])
  }
})

it('still warns on a disabled skipIf() that is new, and on one that is enabled', async () => {
  expect(await change(registered('it'), registered('it.skipIf(false)'))).toMatchObject(warning)
  expect(await change(registered('it'), registered('it.runIf(true)'))).toMatchObject(warning)
  expect(await change(registered('it.skipIf(false)'), registered('it.skipIf(a)'))).toMatchObject(changed('false', 'a'))
  expect(await change(registered('it.skipIf(false)'), registered('it.skipIf(true)'))).toMatchObject(error)
  // Only part of the skip is gone.
  expect(await change(registered('it.skip'), registered('it.skipIf(a)'))).toMatchObject(warning)
})

const local = 'o => o.skip'
it.each([
  `if (true) { var test = ${local} }`, `if (true) var test = ${local}`, `{ { var test = ${local} } }`, `try { var test = ${local} } catch {}`,
  `for (var test = ${local}; ;) break`, `for (var test of [${local}]) {}`, `for (var { test } of xs) {}`, `for (var test in xs) {}`,
  `while (x) { var { test } = { test: ${local} } }`, `switch (x) { case 1: var test = ${local} }`, `var test; var test = ${local}`,
  'if (true) { function test(o) { return o.skip } }', 'if (true) function test(o) {}',
  `var test = require("node:test"); var test = ${local}`, 'export default function test(o) { return o.skip }',
  `const { test } = { test: ${local}, other: require("node:path") }`, `const { other: test } = { test: require("node:test"), other: ${local} }`,
  `const test = { test: ${local}, other: require("node:path") }.test`, `const [test] = [${local}, require("node:test")]`,
  `const [, test] = [require("node:test"), ${local}]`, `const { a: { test } } = { a: { test: ${local} }, b: require("node:test") }`,
  `const { test } = { ...require("node:test"), test: ${local} }`, `const tools = { test: ${local}, path: require("path") }; const { test } = tools`,
  `const tools = { test: ${local}, path: require("path") }; const test = tools["test"]`, `const { test = ${local} } = {}`,
  `const run = ${local}; const test = run`, 'const make = () => o => o.skip; const test = make(require("node:test"))',
  'const { test } = { test(o) { return o.skip }, other: it }', 'const test = JSON.parse(require("x"))', 'const { [name]: test } = require("node:test")',
])('ignores the local function from %s', async source => {
  expect((await change(null, source + '\ntest({ skip: true })')).filter(f => f.rule === 'SKIP_ADDED')).toEqual([])
  if (source.startsWith('export')) return
  expect((await change(null, `it("outer", () => { ${source}\ntest({ skip: true }) })`)).filter(f => f.rule === 'SKIP_ADDED')).toEqual([])
})

it.each([
  'if (true) { let test = o => o.skip }', 'for (let test of xs) {}', 'for (const test of xs) {}', 'try { run() } catch (test) { log(test) }',
  'const run = () => { var test = o => o.skip }', 'function run(test) {}', 'const run = function test() {}',
  '"use strict"; if (true) { function test(o) {} }', 'import x from "x"; if (true) { function test(o) {} }',
  'if (true) { async function test(o) {} }',
  'if (true) { var test = require("node:test") }', 'var test = require("node:test"); var test', 'function test() {} var test = require("node:test")',
  'const { it: test } = require("node:test")', 'const { a: { test } } = { a: require("node:test"), b: o => o.skip }',
  'const { test } = { skip: true, ...require("node:test") }', 'const { test } = { test: require("node:test"), other: o => o.skip }',
  'const [, test] = [o => o.skip, require("node:test")]', 'const { test = require("node:test") } = {}',
  'const { test: { test } = require("node:test") } = {}', 'const test = globalThis.test', 'const { test } = globalThis',
  'const nt = require("node:test"); const tools = { nt }; const test = tools.nt.test', 'const test = (x, it)[0] ?? it',
  'const test = process.env.CI ? it : it.skip', 'const { test, ...rest } = await import("node:test")', 'const { x, ...nt } = require("node:test"); const { test } = nt',
])('still recognizes the framework after %s', async source => {
  expect(await change(source + '\n' + base, source + '\n' + options('true'))).toMatchObject(error)
})

it('keeps a context parameter that a nested function declaration cannot replace', async () => {
  expect(await skips(inBody('if (x) { function t() {} } t.skip()'))).toEqual([['skip'], []])
  expect(await skips(inBody('for (var t of queues) {} t.skip()'))).toEqual([[], []])
})
