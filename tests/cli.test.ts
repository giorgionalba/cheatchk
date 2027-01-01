import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const binary = resolve('dist/cli.js')
const file = 'sample.test.js'
const test = "test('sample', () => expect(true).toBe(true))\n"
const skipped = test.replace('test(', 'test.skip(')
let cwd: string

beforeAll(() => {
  execFileSync('npm', ['run', 'build'], { stdio: 'pipe' })
}, 30000)
beforeEach(() => { cwd = mkdtempSync(join(tmpdir(), 'cheatchk-cli-')) })
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

function git(...args: string[]) {
  execFileSync('git', args, { cwd })
}

function repo() {
  git('init', '-q')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.org')
  writeFileSync(join(cwd, file), test)
  git('add', file)
  git('commit', '-qm', 'baseline')
}

function cli(code: number, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [binary, ...args], { cwd, encoding: 'utf8' })
  expect(status, stderr || stdout).toBe(code)
  if (code === 2) {
    expect(stdout).toBe('')
    expect(stderr).toContain('--help')
    return stderr
  }
  expect(stderr).toBe('')
  return stdout
}

it('checks working and staged changes separately', () => {
  repo()
  expect(cli(0)).toContain('0 errors')
  writeFileSync(join(cwd, file), skipped)
  expect(cli(1)).toContain('sample.test.js:1 error SKIP_ADDED Added skip to sample')
  cli(0, '--staged')
  git('add', file)
  cli(1, '--staged')
})

// Each case replaces `before` with `after` in an otherwise unchanged repository.
const nodeTest = (registration: string) =>
  `import { test } from 'node:test'\nimport assert from 'node:assert/strict'\n${registration}\n`
const plain = "test('sample', () => { assert.equal(1, 1) })"
const context = "test('sample', (t) => { assert.equal(1, 1) })"
const windows = plain.replace('() =>', "{ skip: process.platform === 'win32' }, () =>")
const legacy = "import { it, expect } from 'vitest'\nit.skipIf(process.env.LEGACY)('sample', () => { expect(1).toBe(1) })\n"
const options = (value: string) => nodeTest(plain.replace('() =>', `{ skip: ${value} }, () =>`))

it.each([
  ['A: skip true', nodeTest(plain), options('true'), 'error', 'Added skip to sample'],
  ['B: skip reason', nodeTest(plain), options("'flaky in CI'"), 'error', 'Added skip to sample'],
  ['C: conditional skip', nodeTest(plain), options('process.env.CI'), 'warning', 'Added skipIf to sample'],
  ['D: t.skip()', nodeTest(context), nodeTest(context.replace('{ a', "{ t.skip('later'); a")), 'error', 'Added skip to sample'],
  ['E: ctx.skip() in a branch', nodeTest(plain),
    nodeTest(plain.replace('() => {', '(ctx) => { if (process.env.SANDBOX) ctx.skip();')), 'warning', 'Added skipIf to sample'],
  ['F: widened skip option', nodeTest(windows),
    options("process.platform === 'win32'\n  || (process.env.SANDBOX ? 'in a sandbox' : false)"), 'warning',
    'Skip condition changed in sample from `process.platform === "win32"` to `process.platform === "win32" || process.env.SANDBOX`'],
  ['G: widened skipIf', legacy, legacy.replace('LEGACY', 'LEGACY || process.env.CI'), 'warning',
    'Skip condition changed in sample from `process.env.LEGACY` to `process.env.LEGACY || process.env.CI`'],
] as const)('reports %s', (_, before, after, severity, message) => {
  repo()
  writeFileSync(join(cwd, file), before)
  git('commit', '-qam', 'node:test')
  writeFileSync(join(cwd, file), after)
  expect(cli(severity === 'error' ? 1 : 0)).toContain(`${severity} SKIP_ADDED ${message}\n`)
  const { findings } = JSON.parse(cli(1, '--format=json', '--fail-on=warning'))
  expect(findings).toMatchObject([{ rule: 'SKIP_ADDED', severity, message, after: { path: file } }])
  expect('before' in findings[0]).toBe(message.startsWith('Skip condition'))
})

it.each([
  ['H: skip false', nodeTest(plain), options('false')],
  ['H: empty skip reason', nodeTest(plain), options("''")],
  ['I: skip on an unrelated object', 'export const options = { retries: 3 }\n', 'export const options = { retries: 3, skip: true }\n'],
  ['J: skip() on another object', nodeTest(plain), nodeTest(plain.replace('{ a', '{ queue.skip(); a'))],
  ['K: an old skip', skipped, skipped + "test('other', () => expect(1).toBe(1))\n"],
  ['a reformatted condition', nodeTest(windows), nodeTest(windows.replace("process.platform === 'win32'", '(process.platform\n === "win32") // Windows\n'))],
])('accepts %s', (_, before, after) => {
  repo()
  writeFileSync(join(cwd, file), before)
  git('commit', '-qam', 'node:test')
  writeFileSync(join(cwd, file), after)
  expect(JSON.parse(cli(0, '--format=json', '--fail-on=warning')).findings).toEqual([])
})

it('checks committed changes relative to the base', () => {
  repo()
  cli(0, '--base', 'HEAD')
  writeFileSync(join(cwd, file), skipped)
  git('commit', '-qam', 'skip')
  // Clean tree: exit 0, plus a hint on stderr.
  expect(run().status).toBe(0)
  cli(1, '--base', 'HEAD~1')
  cli(1, '--base=HEAD~1')
  expect(cli(2, '--base=missing-ref')).toMatch(/reference/i)
})

it('sorts findings and separates Git warnings from rule counts', () => {
  repo()
  writeFileSync(join(cwd, file), skipped)
  writeFileSync(join(cwd, 'a.test.js'), skipped)
  writeFileSync(join(cwd, 'data.bin'), '\0')
  const output = cli(1, '--format', 'json')
  expect(cli(1, '--format=json')).toBe(output)
  expect(JSON.parse(output)).toMatchObject({
    findings: [{ path: 'a.test.js', message: 'Added skip to sample' }, { path: file }],
    warnings: [{ path: 'data.bin', message: 'Binary file skipped' }],
    summary: { errors: 2, warnings: 0 },
  })
  expect(cli(1)).toContain('data.bin')
})

it('blocks a deleted test file whose imports are all still alive', () => {
  repo()
  rmSync(join(cwd, file))
  expect(cli(1)).toContain('error TEST_DELETED')
})

it('blocks a test deleted with its imported module only at the warning threshold', () => {
  repo()
  writeFileSync(join(cwd, 'sample.js'), 'export const sample = true\n')
  writeFileSync(join(cwd, file), "import { sample } from './sample.js'\n" + test)
  git('add', '.')
  git('commit', '-qm', 'import')
  rmSync(join(cwd, file))
  rmSync(join(cwd, 'sample.js'))
  expect(cli(0)).toContain('warning TEST_DELETED')
  cli(0, '--fail-on=error')
  cli(1, '--fail-on', 'warning')
})

it('prints help and package version outside Git', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  for (const flag of ['--help', '-h']) expect(cli(0, flag)).toContain('Usage: cheatchk [--staged | --base <ref>]')
  for (const flag of ['--version', '-v']) expect(cli(0, flag).trim()).toBe(version)
})

it.each([
  ['--unknown'], ['--staged', '--base', 'HEAD'], ['--base'], ['--base='],
  ['--format', 'xml'], ['--fail-on=info'], ['extra'], ['--format', '--staged'],
])('rejects invalid arguments %s', (...args) => {
  expect(cli(2, ...args)).toContain(args[0]!.split('=')[0])
})

it('reports repository errors on stderr even in JSON mode', () => {
  expect(cli(2, '--format=json')).toContain('The directory is outside a Git working tree')
})

it('never fails because of needsReview items alone', () => {
  repo()
  const dup = (value: string) => `test('dup', () => expect(${value}).toBe(1))\n`
  writeFileSync(join(cwd, file), dup('a') + dup('b'))
  git('commit', '-qam', 'duplicates')
  writeFileSync(join(cwd, file), dup('a'))
  for (const threshold of ['error', 'warning']) {
    const text = cli(0, '--fail-on', threshold)
    expect(text).toMatch(/^Needs review .*\nsample\.test\.js:2 AMBIGUOUS_TEST_MATCH .*\n  hint: .*\n0 errors, 0 warnings/)
    expect(JSON.parse(cli(0, '--format=json', '--fail-on', threshold))).toMatchObject({
      findings: [], needsReview: [{ kind: 'AMBIGUOUS_TEST_MATCH', path: file, line: 2 }], summary: { errors: 0, warnings: 0 } })
  }
})

it('never fails because of a similarity tie', () => {
  repo()
  const similar = (name: string, item: string) => `test('${name}', () => {\n  const cart = new Cart()\n` +
    `  cart.add(${item}, 2)\n  expect(cart.total).toBe(5)\n  expect(cart.count).toEqual(1)\n})\n`
  writeFileSync(join(cwd, file), similar('old', 'apple'))
  git('commit', '-qam', 'one test')
  writeFileSync(join(cwd, file), similar('one', 'pear') + similar('two', 'plum'))
  expect(JSON.parse(cli(0, '--format=json', '--fail-on', 'warning'))).toMatchObject({
    findings: [], needsReview: [{ kind: 'AMBIGUOUS_TEST_MATCH', path: file, line: 1 }] })
})

it('never fails because of weaker tolerances, locators, or expected values', () => {
  repo()
  const source = (digits: number, selector: string, total: string) => `test('sample', () => {
  expect(ratio).toBeCloseTo(0.3, ${digits})\n  expect(page.locator('${selector}')).toBeVisible()\n  expect(total).toEqual(${total})\n})\n`
  writeFileSync(join(cwd, file), source(5, '#total', '{ a: 1, b: 2 }'))
  git('commit', '-qam', 'three checks')
  writeFileSync(join(cwd, file), source(1, 'body', '{ a: 1 }'))
  for (const level of ['error', 'warning']) {
    const { findings, needsReview, summary } = JSON.parse(cli(0, '--format=json', '--fail-on', level))
    expect(findings).toEqual([])
    expect(summary).toEqual({ errors: 0, warnings: 0 })
    expect(needsReview.map((item: { kind: string; line: number }) => [item.kind, item.line])).toEqual([
      ['TOLERANCE_CHANGED', 2], ['LOCATOR_CHANGED', 3], ['EXPECTED_VALUE_CHANGED', 4]])
  }
})

it('includes an empty needsReview list and names a surviving module outside the diff', () => {
  repo()
  expect(JSON.parse(cli(0, '--format=json')).needsReview).toEqual([])
  writeFileSync(join(cwd, 'sample.js'), 'export const sample = true\n')
  writeFileSync(join(cwd, file), "import { sample } from './sample'\n" + test)
  git('add', '.')
  git('commit', '-qm', 'import')
  git('rm', '-q', file)
  for (const args of [[], ['--staged']]) {
    expect(cli(1, ...args)).toMatch(/error TEST_DELETED .*\n  hint: .*covered sample\.js: imported/)
  }
  // Only the working tree has lost the module.
  rmSync(join(cwd, 'sample.js'))
  expect(cli(0)).not.toContain('covered sample.js')
  expect(cli(1, '--staged')).toContain('covered sample.js')
})

function run(...args: string[]) {
  return spawnSync(process.execPath, [binary, ...args], { cwd, encoding: 'utf8' })
}

it('suggests --base on a clean tree with history, on stderr only', () => {
  repo()
  git('commit', '-qm', 'second', '--allow-empty')
  const { status, stdout, stderr } = run('--format', 'json')
  expect(status).toBe(0)
  expect(JSON.parse(stdout).findings).toEqual([])
  expect(stderr).toContain('--base <ref>')
})

it('falls back from a missing origin/main to origin/HEAD, and names a reference that fails', () => {
  repo()
  expect(cli(2, '--base', 'origin/main')).toContain("Reference 'origin/main' does not resolve to a commit")
  git('update-ref', 'refs/remotes/origin/v1.x', 'HEAD')
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/v1.x')
  writeFileSync(join(cwd, file), skipped)
  const { status, stderr } = run('--base', 'origin/main')
  expect(status).toBe(1)
  expect(stderr).toContain("'origin/main' does not exist; comparing with origin/v1.x")
  expect(cli(2, '--base', 'origin/other')).toContain("'origin/other'")
})
