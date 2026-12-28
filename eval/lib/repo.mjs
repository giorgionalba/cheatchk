import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, gitText, isolatedEnv, parseRaw, runOk } from './git.mjs'

const submodule = '160000'

/** The distinct blobs a pull request needs. Submodule entries name commits, not blobs. */
export function blobs(files) {
  const entries = files.flatMap(f => [f.before, f.after]).filter(Boolean).map(e => e.split(' '))
  return [...new Set(entries.filter(([mode]) => mode !== submodule).map(([, oid]) => oid))]
}

function missing(repo, oids) {
  // Without this, a partial clone would silently go to the network.
  const output = git(repo, ['cat-file', '--batch-check'], {
    input: oids.join('\n') + '\n', env: isolatedEnv({ GIT_NO_LAZY_FETCH: '1' }),
  }).toString()
  return output.split('\n').filter(line => line.endsWith(' missing')).map(line => line.split(' ')[0])
}

/**
 * Returns a bare repository holding every pinned blob. Git verifies that content matches
 * its object ID, so the IDs in the manifest act as checksums.
 */
export async function ensureBlobs(cache, pr, { offline = false } = {}) {
  const repo = join(cache, pr.repo.replace('/', '__') + '__' + pr.number + '.git')
  if (!existsSync(repo)) {
    if (offline) throw new Error('Not cached, and --offline was given')
    mkdirSync(repo, { recursive: true })
    git(repo, ['init', '-q', '--bare', '--template='])
  }
  const wanted = blobs(pr.files)
  const absent = wanted.length ? missing(repo, wanted) : []
  if (absent.length) {
    if (offline) throw new Error(absent.length + ' blobs are not cached, and --offline was given')
    await runOk('git', ['fetch', '-q', '--no-tags', '--no-write-fetch-head', '--filter=blob:none', '--stdin',
      'https://github.com/' + pr.repo + '.git'], { cwd: repo, input: absent.join('\n') + '\n' })
    const still = missing(repo, wanted)
    if (still.length) throw new Error('Upstream did not provide blobs: ' + still.join(', '))
  }
  return repo
}

function commitSide(dir, files, side, parent) {
  git(dir, ['read-tree', '--empty'])
  const input = files.filter(f => f[side]).map(f => f[side] + '\t' + f.path + '\0').join('')
  if (input) git(dir, ['update-index', '-z', '--index-info'], { input })
  const tree = gitText(dir, ['write-tree'])
  return gitText(dir, ['commit-tree', tree, '-m', side, ...(parent ? ['-p', parent] : [])])
}

/**
 * Builds a two-commit repository, `base` then `head`, that contains every changed path with its
 * original bytes and mode. Unchanged files are left out because cheatchk reads only the diff.
 * The files are checked out as data: hooks, filters, and end-of-line conversion are disabled.
 */
export function materialize(objects, files) {
  const dir = mkdtempSync(join(tmpdir(), 'cheatchk-bench-'))
  try {
    git(dir, ['init', '-q', '-b', 'head', '--template='])
    mkdirSync(join(dir, '.git/info'), { recursive: true })
    // This file overrides any .gitattributes in the pull request.
    writeFileSync(join(dir, '.git/info/attributes'), '* -text !eol -filter -ident !working-tree-encoding\n')
    writeFileSync(join(dir, '.git/objects/info/alternates'), join(objects, 'objects') + '\n')
    git(dir, ['config', 'core.hooksPath', '/dev/null'])
    git(dir, ['config', 'core.symlinks', 'true'])
    const base = commitSide(dir, files, 'before')
    const head = commitSide(dir, files, 'after', base)
    git(dir, ['update-ref', 'refs/heads/base', base])
    git(dir, ['update-ref', 'refs/heads/head', head])
    git(dir, ['read-tree', '--empty'])
    git(dir, ['read-tree', '-m', '-u', 'head'])
    verify(dir, files)
    return dir
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

const canonical = files => JSON.stringify(files.map(f => [f.path, f.before, f.after])
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/** Fails unless the repository reproduces the pinned diff exactly and its working tree is clean. */
function verify(dir, files) {
  const actual = parseRaw(git(dir, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', 'base', 'head', '--']))
  if (canonical(actual) !== canonical(files)) throw new Error('The rebuilt diff differs from the manifest')
  const status = git(dir, ['status', '--porcelain', '-z', '--ignored', '--untracked-files=all']).toString()
  if (status) throw new Error('The rebuilt working tree is not clean')
}
