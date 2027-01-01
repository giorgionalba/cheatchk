import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { findRepoRoot, readDiff } from '../src/git.js'

let root: string
const git = (...args: string[]) => execFileSync('git', args, {
  cwd: root, shell: false, stdio: 'pipe', encoding: 'utf8',
}).trim()
const write = (path: string, content: string | Buffer) => writeFileSync(join(root, path), content)
const staged = { kind: 'staged' } as const
function commit() {
  git('add', '-A')
  git('commit', '-qm', 'fixture')
}

beforeEach(() => {
  // Git reports real paths, and tmpdir() can sit behind a symlink (/var on macOS).
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cheatchk-')))
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.org')
  git('config', 'commit.gpgsign', 'false')
  write('a', 'original\n')
  commit()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('includes untracked files except ignored paths from any subdirectory', () => {
  mkdirSync(join(root, 'sub'))
  write('.git/info/exclude', 'ignored\n')
  write('ignored', 'x')
  write('new file', '')
  expect(readDiff(join(root, 'sub'))).toMatchObject({ root, warnings: [], files: [{
    path: 'new file', status: 'A', untracked: true, before: { exists: false },
    after: { content: '', origin: { kind: 'worktree' } },
  }] })
  expect(readDiff(root, staged).files).toEqual([])
})

it('compares modified files to the pinned commit', () => {
  write('a', 'changed')
  expect(readDiff(root).files).toMatchObject([{ status: 'M',
    before: { content: 'original\n', origin: { oid: git('rev-parse', 'HEAD') } },
    after: { content: 'changed' },
  }])
})

it('keeps deleted content', () => {
  rmSync(join(root, 'a'))
  expect(readDiff(root).files).toMatchObject([{ status: 'D',
    before: { content: 'original\n' }, after: { exists: false } }])
})

it('uses the old path for a rename', () => {
  git('mv', 'a', 'new name')
  expect(readDiff(root).files).toMatchObject([{ status: 'R', oldPath: 'a', path: 'new name',
    similarity: 100, before: { content: 'original\n' }, after: { content: 'original\n' } }])
})

it('reads copies from a modified source', () => {
  write('copy', 'original\n')
  write('a', 'changed')
  git('add', '.')
  expect(readDiff(root).files.find(f => f.status === 'C')).toMatchObject({
    oldPath: 'a', path: 'copy', before: { content: 'original\n' },
  })
})

it('preserves literal names and BOM in names and text', () => {
  const path = '\uFEFF- [a]*\t"λ⭐\n '
  write(path, '\uFEFFold')
  commit()
  write(path, 'new')
  git('add', '.')
  expect(readDiff(root, staged).files).toMatchObject([{ path,
    before: { content: '\uFEFFold' }, after: { content: 'new' } }])
})

it('isolates staged content from a disk revert', () => {
  write('a', 'staged')
  git('add', 'a')
  write('a', 'original\n')
  expect(readDiff(root).files).toEqual([])
  expect(readDiff(root, staged).files).toMatchObject([{ status: 'M',
    after: { content: 'staged', origin: { kind: 'index' } } }])
})

it('reconciles a staged deletion with an untracked replacement', () => {
  git('rm', 'a')
  write('a', 'replacement')
  expect(readDiff(root).files).toMatchObject([{ status: 'M', untracked: true,
    before: { content: 'original\n' }, after: { content: 'replacement' } }])
})

it('uses the fork point and includes local changes', () => {
  const oid = git('rev-parse', 'HEAD')
  git('branch', 'topic')
  write('main-only', 'main')
  commit()
  git('switch', 'topic')
  write('a', 'topic')
  commit()
  write('a', 'local')
  write('extra', 'new')
  expect(readDiff(root, { kind: 'base', ref: 'main' }).files).toMatchObject([
    { path: 'a', before: { origin: { oid } }, after: { content: 'local' } },
    { path: 'extra', untracked: true },
  ])
})

it('handles an unborn branch in all modes', () => {
  git('switch', '--orphan', 'empty')
  write('b', 'index')
  write('gone', 'index')
  git('add', '.')
  rmSync(join(root, 'gone'))
  write('b', 'disk')
  write('c', 'new')
  expect(readDiff(root).files).toMatchObject([
    { path: 'b', status: 'A', after: { content: 'disk' } }, { path: 'c', untracked: true },
  ])
  expect(readDiff(root, staged).files).toMatchObject([
    { path: 'b', after: { content: 'index' } }, { path: 'gone' },
  ])
  expect(() => readDiff(root, { kind: 'base', ref: 'main' })).toThrow(/without HEAD/)
})

it('warns on binary and malformed UTF-8 content', () => {
  write('a', Buffer.from([0]))
  write('bad', Buffer.from([255]))
  expect(readDiff(root)).toMatchObject({ files: [], warnings: [
    { path: 'a', message: expect.stringMatching(/Binary/) },
    { path: 'bad', message: expect.stringMatching(/UTF-8/) },
  ] })
})

it('skips symlinks including changes of type', () => {
  rmSync(join(root, 'a'))
  symlinkSync('missing', join(root, 'a'))
  expect(readDiff(root)).toMatchObject({ files: [], warnings: [{ path: 'a' }] })
})

it('skips gitlinks', () => {
  git('update-index', '--add', '--cacheinfo', '160000', git('rev-parse', 'HEAD'), 'nested')
  expect(readDiff(root, staged)).toMatchObject({ files: [], warnings: [{ path: 'nested' }] })
})

it('groups conflict stages into one warning', () => {
  git('switch', '-c', 'side')
  write('a', 'side\n')
  commit()
  git('switch', 'main')
  write('a', 'main\n')
  commit()
  expect(() => git('merge', 'side')).toThrow()
  for (const mode of [undefined, staged]) {
    expect(readDiff(root, mode)).toMatchObject({ files: [], warnings: [{ path: 'a' }] })
  }
})

it('reports an invalid ref or missing worktree', () => {
  expect(() => readDiff(root, { kind: 'base', ref: '--help' })).toThrow("Reference '--help' does not resolve")
  rmSync(join(root, '.git'), { recursive: true })
  expect(() => findRepoRoot(root)).toThrow(/working tree/)
})

it.skipIf(process.platform === 'win32')('keeps NUL records aligned after an invalid rename', () => {
  // Commit the name through Git objects: some file systems (APFS) reject non-UTF-8 names.
  write('b', 'unique')
  git('rm', '-q', 'a')
  const blob = git('hash-object', '-w', 'b')
  const tree = execFileSync('git', ['mktree', '-z'], {
    cwd: root, encoding: 'utf8',
    input: Buffer.concat([Buffer.from(`100644 blob ${blob}\t`), Buffer.from([255, 0])]),
  }).trim()
  git('update-ref', 'HEAD', git('commit-tree', tree, '-m', 'fixture'))
  write('z', 'last')
  git('add', '.')
  expect(readDiff(root)).toMatchObject({
    files: [{ path: 'z' }], warnings: [{ path: '0xff' }],
  })
})

it('uses disk type even when the index contains a symlink', () => {
  const path = join(root, 'a')
  rmSync(path)
  symlinkSync('missing', path)
  git('add', 'a')
  rmSync(path)
  write('a', 'regular')
  expect(readDiff(root)).toMatchObject({ files: [{ after: { content: 'regular' } }], warnings: [] })
  expect(readDiff(root, staged)).toMatchObject({ files: [], warnings: [{ path: 'a' }] })
})

it('ignores an identical untracked replacement in working mode', () => {
  git('rm', 'a')
  write('a', 'original\n')
  expect(readDiff(root).files).toEqual([])
  expect(readDiff(root, staged).files).toMatchObject([{ status: 'D' }])
})

it('warns for status T when a committed symlink becomes a regular file', () => {
  symlinkSync('a', join(root, 'link'))
  commit()
  rmSync(join(root, 'link'))
  write('link', 'regular')
  expect(git('diff', '--name-status', 'HEAD', '--')).toBe('T\tlink')
  expect(readDiff(root)).toMatchObject({
    files: [], warnings: [{ path: 'link', message: 'Symlink skipped' }],
  })
})
