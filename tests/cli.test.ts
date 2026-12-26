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

it('checks committed changes relative to the base', () => {
  repo()
  cli(0, '--base', 'HEAD')
  writeFileSync(join(cwd, file), skipped)
  git('commit', '-qam', 'skip')
  cli(0)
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
