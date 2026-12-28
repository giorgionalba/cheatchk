#!/usr/bin/env node
// Maintainers only: resolves the pull requests of a set to exact SHAs and writes its manifest.
// Usage: node eval/pin.mjs <honest-ci|held-out>
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, parseRaw, pool, runOk } from './lib/git.mjs'
import { evalRoot, loadSet } from './lib/sets.mjs'

const api = (...args) => runOk('gh', ['api', ...args])

/** Expresses GitHub's file list as path -> object, splitting a rename into a deletion and an addition. */
export function expectedChanges(files) {
  const expected = new Map()
  for (const { filename, previous_filename: previous, status, sha } of files) {
    if (status === 'removed') expected.set(filename, { kind: 'removed', sha })
    else expected.set(filename, { kind: status === 'modified' || status === 'changed' ? 'modified' : 'added', sha })
    if (status === 'renamed' && !expected.has(previous)) expected.set(previous, { kind: 'removed' })
  }
  return expected
}

export function mismatches(files, expected) {
  const problems = []
  const actual = new Map(files.map(f => [f.path, f]))
  for (const [path, { kind, sha }] of expected) {
    const file = actual.get(path)
    if (!file) { problems.push('missing ' + path); continue }
    const found = !file.before ? 'added' : !file.after ? 'removed' : 'modified'
    // A path may be renamed away and replaced by another file in the same pull request.
    if (found !== kind && found !== 'modified') problems.push(`${path}: ${found}, GitHub says ${kind}`)
    const oid = (kind === 'removed' ? file.before : file.after)?.split(' ')[1]
    if (sha && oid !== sha) problems.push(`${path}: object ${oid}, GitHub says ${sha}`)
  }
  for (const path of actual.keys()) if (!expected.has(path)) problems.push('unexpected ' + path)
  return problems
}

async function pin({ repo, number }) {
  const pr = JSON.parse(await api(`repos/${repo}/pulls/${number}`))
  const base = JSON.parse(await api(`repos/${repo}/compare/${pr.base.sha}...${pr.head.sha}`,
    '--jq', '{sha: .merge_base_commit.sha}')).sha
  const listed = (await api('--paginate', `repos/${repo}/pulls/${number}/files?per_page=100`,
    '--jq', '.[] | {filename, previous_filename, status, sha}')).trim().split('\n').map(line => JSON.parse(line))
  if (listed.length !== pr.changed_files) throw new Error(`GitHub listed ${listed.length} of ${pr.changed_files} files`)
  const dir = mkdtempSync(join(tmpdir(), 'cheatchk-pin-'))
  try {
    git(dir, ['init', '-q', '--bare', '--template='])
    // Trees only. No file contents are downloaded here.
    await runOk('git', ['fetch', '-q', '--depth=1', '--filter=blob:none', '--no-tags',
      `https://github.com/${repo}.git`, base, pr.head.sha], { cwd: dir })
    const files = parseRaw(git(dir, ['diff-tree', '-r', '--raw', '-z', '--no-renames', '--no-abbrev', base, pr.head.sha, '--']))
    const problems = mismatches(files, expectedChanges(listed))
    if (problems.length) throw new Error('The diff differs from GitHub:\n  ' + problems.join('\n  '))
    return {
      repo, number, url: pr.html_url, title: pr.title, merged: pr.merged,
      license: pr.base.repo.license?.spdx_id ?? null,
      baseTip: pr.base.sha, mergeBase: base, head: pr.head.sha,
      githubChangedFiles: listed.length,
      renames: listed.filter(f => f.status === 'renamed').map(f => [f.previous_filename, f.filename]),
      files,
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

/** One file per line keeps the manifest compact and its diffs readable. */
export function serialize(prs) {
  const list = (items, pad) => items.length
    ? '[\n' + items.map(item => pad + '  ' + JSON.stringify(item)).join(',\n') + '\n' + pad + ']' : '[]'
  return '{\n"prs": [\n' + prs.map(({ files, renames, ...pr }) => {
    const head = JSON.stringify(pr, null, 2).slice(0, -2)
    return `${head},\n  "renames": ${list(renames, '  ')},\n  "files": ${list(files, '  ')}\n}`
  }).join(',\n') + '\n]\n}\n'
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const set = process.argv[2]
  let failures = 0
  const pinned = (await pool(loadSet(set), 8, async pr => {
    try {
      const result = await pin(pr)
      console.error('pinned  ' + pr.id + '  ' + result.files.length + ' paths')
      return result
    } catch (error) {
      failures++
      console.error('FAILED  ' + pr.id + '  ' + error.message)
    }
  })).filter(Boolean)
  writeFileSync(join(evalRoot, set, 'manifest.json'), serialize(pinned))
  if (failures) process.exitCode = 1
}
