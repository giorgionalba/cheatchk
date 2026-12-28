import { execFileSync, spawnSync } from 'node:child_process'
import { lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { interpret } from '../lib/cheatchk.mjs'
import { git, gitText, isolatedEnv } from '../lib/git.mjs'
import { caseRows, reviewCounts, score } from '../lib/metrics.mjs'
import { materialize } from '../lib/repo.mjs'
import { evalRoot, groupCases, isPositive, loadSet, readJson } from '../lib/sets.mjs'
import { expectedChanges, mismatches } from '../pin.mjs'

const finding = (severity, path = 'a.test.ts', extra = {}) => ({ rule: 'TEST_DELETED', severity, path, line: 1, message: 'm', ...extra })
const cliRun = (status, report) => ({ status, stdout: JSON.stringify(report), stderr: '' })

it('counts failures apart from clean results', () => {
  const ok = (positive, error) => ({ status: 'ok', positive, flagged: { error, warning: true } })
  const rows = [ok(true, true), ok(true, false), ok(false, true), ok(false, false), ok(false, false), { status: 'failed', positive: true }]
  expect(score(rows, 'error')).toEqual({ tp: 1, fp: 1, tn: 2, fn: 1, failed: 1, recall: 0.5, fpRate: 1 / 3, precision: 0.5 })
  expect(score([], 'error')).toMatchObject({ recall: null, fpRate: null, precision: null })
})

it('makes a pull request positive only when one of its cases is real weakening', () => {
  const group = (...labels) => groupCases('honest-ci', labels.map(label => ({ repo: 'o/r', number: 1, label })))
  expect(group('justified', 'real')).toMatchObject([{ positive: true }])
  expect(group('wrong', 'justified')).toMatchObject([{ positive: false }])
  expect(() => group('typo')).toThrow('Unknown label')
})

it('keeps both sets complete, pinned, and disjoint', () => {
  const honest = loadSet('honest-ci')
  const heldOut = loadSet('held-out')
  const count = set => [set.length, set.flatMap(pr => pr.cases).length, set.filter(pr => pr.positive).length]
  expect(count(honest)).toEqual([37, 38, 9])
  expect(count(heldOut)).toEqual([20, 20, 10])
  expect(honest.find(pr => pr.id === 'franklioxygen/MyTube#340')).toMatchObject({ positive: false, cases: [{}, {}] })

  const used = [...honest.map(pr => pr.id),
    ...readJson(join(evalRoot, 'honest-ci/cases.json')).excluded.map(c => c.repo + '#' + c.number)]
  expect(used).toHaveLength(39)
  expect(heldOut.filter(pr => used.includes(pr.id))).toEqual([])
  for (const { id, pin } of [...honest, ...heldOut]) {
    expect(pin?.mergeBase, id).toMatch(/^[0-9a-f]{40}$/)
    expect(pin.head, id).toMatch(/^[0-9a-f]{40}$/)
    expect(pin.files.length, id).toBeGreaterThan(0)
  }
})

it('rejects a CLI run whose exit code and report disagree', () => {
  const report = { findings: [finding('warning')], warnings: [] }
  expect(interpret([cliRun(0, report), cliRun(1, report)])).toMatchObject({
    flagged: { error: false, warning: true }, exitCodes: { error: 0, warning: 1 } })
  expect(() => interpret([cliRun(1, report), cliRun(1, report)])).toThrow('contradicts')
  expect(() => interpret([cliRun(2, report), cliRun(2, report)])).toThrow('exited with 2')
})

it('keeps Phase 2 fields, drops quoted source, and reports missing support as null', () => {
  const report = { warnings: [], findings: [
    finding('warning', 'a.test.ts', { needsReview: true, reviewHint: 'why', before: { text: 'source' } })] }
  const { findings } = interpret([cliRun(0, report), cliRun(1, report)])
  expect(findings).toEqual([finding('warning', 'a.test.ts', { needsReview: true, reviewHint: 'why' })])
  expect(reviewCounts([{ status: 'ok', positive: true, findings }]))
    .toEqual({ items: 1, prs: 1, positivePrs: 1, negativePrs: 0 })
  expect(reviewCounts([{ status: 'ok', positive: true, findings: [finding('error')] }])).toBeNull()
})

it('counts the needsReview list without treating it as a finding', () => {
  const item = { kind: 'AMBIGUOUS_TEST_MATCH', path: 'a.test.ts', line: 1, message: 'm', reviewHint: 'why' }
  const report = needsReview => ({ findings: [], needsReview, warnings: [] })
  const [some, none] = [[item, item], []].map(list =>
    ({ status: 'ok', positive: false, ...interpret([cliRun(0, report(list)), cliRun(0, report(list))]) }))
  expect(some).toMatchObject({ flagged: { error: false, warning: false }, needsReview: [item, item] })
  expect(reviewCounts([some, none])).toEqual({ items: 2, prs: 1, positivePrs: 0, negativePrs: 1 })
  expect(reviewCounts([none])).toEqual({ items: 0, prs: 0, positivePrs: 0, negativePrs: 0 })
})

it('limits a case to its own files, under old and new names', () => {
  const pr = { id: 'o/r#1', status: 'ok', renames: [['old.test.ts', 'new.test.ts']],
    findings: [finding('error', 'old.test.ts'), finding('warning', 'other.test.ts')],
    cases: [['new.test.ts'], ['other.test.ts'], ['clean.test.ts']].map((files, i) => ({ flag: String(i), label: 'real', files })) }
  expect(caseRows('honest-ci', [pr], isPositive).map(row => row.flagged)).toEqual([
    { error: true, warning: true }, { error: false, warning: true }, { error: false, warning: false }])
})

it('compares a rebuilt diff with the file list from GitHub', () => {
  const a = 'a'.repeat(40)
  const b = 'b'.repeat(40)
  const files = [{ path: 'old', before: '100644 ' + a, after: null }, { path: 'new', before: null, after: '100644 ' + b }]
  const listed = [{ filename: 'new', previous_filename: 'old', status: 'renamed', sha: b }]
  expect(mismatches(files, expectedChanges(listed))).toEqual([])
  expect(mismatches(files.slice(1), expectedChanges(listed))).toEqual(['missing old'])
  expect(mismatches(files, expectedChanges([{ ...listed[0], sha: a }]))).toHaveLength(1)
})

it('rebuilds awkward changes byte for byte', () => {
  const objects = mkdtempSync(join(tmpdir(), 'cheatchk-eval-test-'))
  let dir
  try {
    git(objects, ['init', '-q', '--bare', '--template='])
    const blob = content => gitText(objects, ['hash-object', '-w', '--stdin'], { input: content })
    const file = (content, mode = '100644') => mode + ' ' + blob(content)
    const files = [
      { path: '.gitattributes', before: null, after: file('* text eol=lf\n*.big filter=lfs\n') },
      { path: '.gitignore', before: null, after: file('ignored/\n') },
      { path: 'binary', before: file(Buffer.from([0, 1])), after: file(Buffer.from([0, 2])) },
      { path: 'crlf.txt', before: null, after: file('a\r\nb\r\n') },
      { path: 'deleted "λ".ts', before: file('gone'), after: null },
      { path: 'ignored/tracked.ts', before: file('1'), after: file('2') },
      { path: 'link', before: null, after: file('/etc/passwd', '120000') },
      { path: 'moved.sh', before: null, after: file('same', '100755') },
      { path: 'original.sh', before: file('same', '100755'), after: null },
      { path: 'vendor', before: '160000 ' + 'a'.repeat(40), after: '160000 ' + 'b'.repeat(40) },
    ]
    dir = materialize(objects, files) // Throws unless the diff matches and the tree is clean.
    expect(readFileSync(join(dir, 'crlf.txt'), 'utf8')).toBe('a\r\nb\r\n')
    expect(readFileSync(join(dir, 'ignored/tracked.ts'), 'utf8')).toBe('2')
    expect(lstatSync(join(dir, 'link')).isSymbolicLink()).toBe(true)
    expect(execFileSync('git', ['diff', '--name-status', '-M', 'base'], { cwd: dir, env: isolatedEnv(), encoding: 'utf8' }))
      .toContain('R100\toriginal.sh\tmoved.sh')
  } finally {
    rmSync(objects, { recursive: true, force: true })
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

it('never overwrites earlier results', () => {
  const existing = join(evalRoot, 'honest-ci/cases.json')
  const { status, stderr } = spawnSync(process.execPath,
    [join(evalRoot, 'run.mjs'), '--out', existing, '--cli', join(evalRoot, 'run.mjs')], { encoding: 'utf8' })
  expect(stderr).toContain('Refusing to overwrite')
  expect(status).toBe(2)
})
