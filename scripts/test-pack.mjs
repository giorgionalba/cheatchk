// Packs cheatchk, installs the tarball outside the repository, and runs the installed command.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'cheatchk-pack-'))
const app = join(temp, 'app')
const repo = join(temp, 'repo')
const run = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8' })
// npm passes its flags on to scripts; without this, a dry run would leave nothing to install.
const npm = (cwd, ...args) => run(cwd, 'npm', ...args, '--dry-run=false')

// Each sample uses syntax that only its own grammar accepts: a TypeScript cast, JSX, a Python def.
const samples = [
  ['a.test.js', "it('js', () => { expect(1).toBe(1) })\n", "it.skip('js', () => { expect(1).toBe(1) })\n"],
  ['b.test.ts', "it('ts', () => { expect(<number>one).toBe(1) })\n", "it('ts', () => { <number>one })\n"],
  ['c.test.tsx', "it('tsx', () => { expect(<A />).toBe(5) })\n", "it('tsx', () => { expect(<A />).toBeDefined() })\n"],
  ['test_d.py', 'def test_py():\n    assert one == 1\n', 'def test_py():\n    pass\n'],
]
const expected = [
  'a.test.js:1 error SKIP_ADDED',
  'b.test.ts:1 error ASSERTS_REMOVED',
  'c.test.tsx:1 warning ASSERT_WEAKENED',
  'test_d.py:1 error ASSERTS_REMOVED',
]

// npm rewrites a manifest it dislikes and only warns, for instance dropping the command.
function checkPublishManifest() {
  // Not npm(): this must stay a dry run. Its exit status is ignored, as it may fail when logged out.
  const { stdout, stderr } = spawnSync('npm', ['publish', '--dry-run', '--ignore-scripts', '--loglevel=notice'],
    { cwd: root, encoding: 'utf8' })
  const output = `${stdout}${stderr}`
  assert.match(output, /cheatchk@/, `npm publish --dry-run did not run:\n${output}`)
  const complaints = output.split('\n')
    .filter(line => /auto-corrected|npm pkg fix|errors corrected|bin\[|No bin file found/i.test(line))
  assert.deepEqual(complaints, [], 'npm publish would rewrite or reject package.json')
}

function checkTarball({ files }) {
  const built = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .filter(path => path.endsWith('.ts'))
    .map(path => 'dist/' + path.replaceAll('\\', '/').slice(0, -3))
    .flatMap(path => [path + '.js', path + '.d.ts'])
  const wanted = ['LICENSE', 'README.md', 'SKILL.md', 'docs/reference.md', 'package.json', ...built]
  assert.deepEqual(files.map(file => file.path).sort(), wanted.sort(),
    'unexpected tarball contents (if dist/ has stale files, delete it and rebuild)')
  assert.equal(files.find(file => file.path === 'dist/cli.js').mode & 0o111, 0o111, 'dist/cli.js is not executable')
}

function checkInstalled() {
  const installed = join(app, 'node_modules', 'cheatchk')
  const { version, bin, engines, repository, homepage, bugs } = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'))
  const url = 'https://github.com/giorgionalba/cheatchk'
  assert.deepEqual({ bin, engines, repository, homepage, bugs }, {
    bin: { cheatchk: 'dist/cli.js' },
    engines: { node: '>=20.1.0' },
    repository: { type: 'git', url: `git+${url}.git` },
    homepage: `${url}#readme`,
    bugs: { url: `${url}/issues` },
  })
  assert.match(readFileSync(join(installed, 'dist', 'cli.js'), 'utf8'), /^#!\/usr\/bin\/env node\n/)
  return version
}

function checkFindings(version) {
  const cli = join(app, 'node_modules', '.bin', 'cheatchk')
  assert.equal(run(repo, cli, '--version').trim(), version)
  const write = column => samples.forEach(sample => writeFileSync(join(repo, sample[0]), sample[column]))
  run(repo, 'git', 'init', '-q')
  write(1)
  run(repo, 'git', 'add', '.')
  run(repo, 'git', '-c', 'user.name=Test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'baseline')
  assert.deepEqual(JSON.parse(run(repo, cli, '--format', 'json')).findings, [])

  write(2)
  const { status, stdout, stderr } = spawnSync(cli, ['--format', 'json'], { cwd: repo, encoding: 'utf8' })
  assert.equal(status, 1, stderr || stdout)
  const found = JSON.parse(stdout).findings.map(f => `${f.path}:${f.line} ${f.severity} ${f.rule}`)
  assert.deepEqual(found.sort(), expected)
}

try {
  mkdirSync(app)
  mkdirSync(repo)
  // npm 12 prints an object keyed by package name; earlier versions print an array.
  const [packed] = Object.values(JSON.parse(npm(root, 'pack', '--json', '--pack-destination', temp)))
  checkTarball(packed)
  checkPublishManifest()
  writeFileSync(join(app, 'package.json'), '{ "private": true }\n')
  // Grammars are WASM, so no install script (native build) may be needed.
  npm(app, 'install', join(temp, packed.filename), '--omit=dev', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund')
  checkFindings(checkInstalled())
  console.log(`${packed.filename}: ${packed.files.length} files, installed and ran outside the repository\n${expected.join('\n')}`)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
