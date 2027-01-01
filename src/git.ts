import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DiffMode, FileDiff, FileMode, FileSnapshot, Origin } from './types.js'

export interface GitWarning { path?: string; message: string }
export interface DiffResult {
  root: string
  files: readonly FileDiff[]
  warnings: readonly GitWarning[]
  /** Messages about how the comparison was made. They are not part of the report. */
  notes: readonly string[]
  /** Whether a regular file exists at a repository path in the new version. */
  exists(path: string): boolean
}

const maxBuffer = 64 * 1024 * 1024
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function git(cwd: string, args: string[], context = 'Git command failed: ' + args[0]): Buffer {
  try {
    return execFileSync('git', args, { cwd, encoding: 'buffer', shell: false, maxBuffer, stdio: 'pipe' })
  } catch (cause) {
    const { code } = cause as NodeJS.ErrnoException
    if (code === 'ENOENT') throw new Error('Git was not found on PATH', { cause })
    if (code === 'ENOBUFS') throw new Error('Git output exceeded the 64 MiB limit', { cause })
    throw new Error(context, { cause })
  }
}

function line(output: Buffer): string {
  return utf8.decode(output).replace(/\n$/, '')
}

export function findRepoRoot(cwd: string): string {
  return line(git(cwd, ['rev-parse', '--show-toplevel'],
    'The directory is outside a Git working tree'))
}

function exitOne(error: unknown): boolean {
  return error instanceof Error && (error.cause as { status?: number } | undefined)?.status === 1
}

/** The commit that a revision names, or undefined if it names none. */
function commit(root: string, ref: string) {
  try {
    return line(git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}']))
  } catch {
    return undefined
  }
}

/** The default branch of `origin`, such as `origin/v1.x`. */
function originHead(root: string) {
  try {
    return line(git(root, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])).replace(/^refs\/remotes\//, '')
  } catch {
    return undefined
  }
}

function resolveBase(root: string, ref: string, notes: string[]) {
  const tip = commit(root, ref)
  if (tip) return tip
  // `origin/main` is the documented example, but not every default branch has that name.
  const fallback = ref === 'origin/main' ? originHead(root) : undefined
  const other = fallback && commit(root, fallback)
  if (!other) throw new Error(`Reference '${ref}' does not resolve to a commit`)
  notes.push(`'${ref}' does not exist; comparing with ${fallback} (from origin/HEAD)`)
  return other
}

function resolveLeft(root: string, mode: DiffMode, notes: string[]): string | undefined {
  let head: string
  try {
    head = line(git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', 'HEAD^{commit}']))
  } catch (error) {
    if (!exitOne(error)) throw error
    const ref = line(git(root, ['symbolic-ref', '--quiet', 'HEAD'], 'Cannot read HEAD'))
    if (!ref.startsWith('refs/heads/')) throw new Error('Invalid HEAD', { cause: error })
    try {
      git(root, ['show-ref', '--verify', '--quiet', ref], 'Cannot read HEAD')
    } catch (missing) {
      if (!exitOne(missing)) throw missing
      if (mode.kind === 'base') throw new Error('Cannot determine the merge base without HEAD', { cause: missing })
      return undefined
    }
    throw new Error('HEAD does not resolve to a commit', { cause: error })
  }
  if (mode.kind !== 'base') return head
  const tip = resolveBase(root, mode.ref, notes)
  return line(git(root, ['merge-base', tip, head], 'Cannot determine a common ancestor'))
}

function* fields(data: Buffer): Generator<Buffer, void> {
  let start = 0
  while (start < data.length) {
    const end = data.indexOf(0, start)
    if (end <= start) throw new Error('Git returned an empty field or a missing NUL terminator')
    yield data.subarray(start, end)
    start = end + 1
  }
}

function decodePath(raw: Buffer, warnings: GitWarning[]) {
  try {
    return utf8.decode(raw)
  } catch {
    warnings.push({ path: '0x' + raw.toString('hex'), message: 'Path is not valid UTF-8' })
    return undefined
  }
}

type Entry = { mode: FileMode; hash?: string }
function metadata(record: Buffer) {
  const tab = record.indexOf(9)
  const match = /^(100644|100755|120000|160000|040000) (?:([a-f0-9]+) ([0-3])|(?:blob|tree|commit) ([a-f0-9]+))$/
    .exec(record.subarray(0, tab).toString())
  if (!match || tab < 0 || tab === record.length - 1) throw new Error('Invalid Git metadata')
  return {
    raw: record.subarray(tab + 1),
    entry: { mode: match[1] as FileMode, hash: (match[2] ?? match[4])! },
    stage: match[3],
  }
}

type Change = Pick<FileDiff, 'path' | 'untracked'> & (
  | { status: 'A' | 'M' | 'D' | 'T' }
  | { status: 'R' | 'C'; oldPath: string; similarity: number }
)

function enumerate(root: string, left: string | undefined, staged: boolean, warnings: GitWarning[]) {
  const index = new Map<string, Entry>()
  const changes = new Map<string, Change>()
  const conflicts = new Set<string>()
  for (const record of fields(git(root, ['ls-files', '--stage', '-z', '--']))) {
    const { raw, entry, stage } = metadata(record)
    const path = decodePath(raw, warnings)
    if (!path) continue
    if (stage !== '0') conflicts.add(path)
    else index.set(path, entry)
  }

  if (!left && !staged) {
    for (const path of index.keys()) changes.set(path, { status: 'A', path, untracked: false })
  } else {
    const records = fields(git(root, ['diff', ...(staged ? ['--cached'] : []),
      '--name-status', '-z', '-M', '-C', ...(left ? [left] : []), '--']))
    function nextPath() {
      const field = records.next()
      if (field.done) throw new Error('Missing path in git diff output')
      return decodePath(field.value, warnings)
    }
    for (const raw of records) {
      const code = raw.toString()
      const first = nextPath()
      if (/^[RC]\d{1,3}$/.test(code)) {
        const path = nextPath()
        const similarity = Number(code.slice(1))
        if (similarity > 100) throw new Error('Invalid Git similarity score')
        if (first && path) changes.set(path, {
          status: code.startsWith('R') ? 'R' : 'C', oldPath: first, path, similarity, untracked: false,
        })
        continue
      }
      const status = /^M\d+$/.test(code) ? 'M' : code
      if (!first) continue
      if (status === 'U') conflicts.add(first)
      else if (status === 'A' || status === 'M' || status === 'D' || status === 'T') {
        changes.set(first, { status, path: first, untracked: false })
      } else throw new Error('Unknown Git status: ' + code)
    }
  }
  if (!staged) {
    for (const raw of fields(git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--']))) {
      const path = decodePath(raw, warnings)
      if (!path) continue
      const status = changes.get(path)?.status === 'D' ? 'M' : 'A'
      changes.set(path, { path, status, untracked: true })
    }
  }
  for (const path of conflicts) {
    changes.delete(path)
    warnings.push({ path, message: 'Unresolved merge conflict' })
  }
  return { index, changes, conflicts }
}

function diskEntry(root: string, path: string): Entry | undefined {
  let current = root
  const parts = path.split('/')
  for (const [i, part] of parts.entries()) {
    if (!part || part === '.' || part === '..') throw new Error('Invalid Git path: ' + path)
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat) return undefined
    if (stat.isSymbolicLink()) return { mode: '120000' }
    if (i < parts.length - 1 && stat.isDirectory()) continue
    if (stat.isFile() && i === parts.length - 1) {
      return { mode: stat.mode & 0o100 ? '100755' : '100644' }
    }
    return { mode: '040000' }
  }
  return undefined
}

function isFile(root: string, path: string) {
  try {
    return diskEntry(root, path)?.mode.startsWith('100') ?? false
  } catch {
    // For example, a path too long for the file system.
    return false
  }
}

function snapshot(root: string, path: string, entry: Entry | undefined, origin: Origin): FileSnapshot {
  if (!entry) return { origin: { kind: 'empty' }, exists: false, binary: false }
  const context = 'Cannot read ' + path + ' from ' + origin.kind
  let data: Buffer
  if (origin.kind === 'worktree') {
    try {
      data = readFileSync(join(root, path))
    } catch (cause) {
      throw new Error(context + '. Run the analysis again', { cause })
    }
  } else {
    const prefix = origin.kind === 'commit' ? origin.oid : ':0'
    data = git(root, ['show', prefix + ':' + path, '--'], context)
  }
  const base = { origin, exists: true as const, mode: entry.mode, ...(entry.hash && { hash: entry.hash }) }
  if (data.includes(0)) return { ...base, binary: true }
  return { ...base, binary: false, content: utf8.decode(data) }
}

export function readDiff(cwd: string, mode: DiffMode = { kind: 'working' }): DiffResult {
  const root = findRepoRoot(cwd)
  const notes: string[] = []
  const left = resolveLeft(root, mode, notes)
  const staged = mode.kind === 'staged'
  const warnings: GitWarning[] = []
  const files: FileDiff[] = []
  const { index, changes, conflicts } = enumerate(root, left, staged, warnings)
  for (const change of changes.values()) {
    const { path, status } = change
    const oldPath = 'oldPath' in change ? change.oldPath : path
    if (conflicts.has(oldPath)) continue
    let previous: Entry | undefined
    if (left && status !== 'A') {
      const tree = git(root, ['--literal-pathspecs', 'ls-tree', '-z', left, '--', oldPath])
      const record = fields(tree).next()
      if (record.done) throw new Error('Missing previous entry for ' + oldPath)
      previous = metadata(record.value).entry
    }
    let current: Entry | undefined
    if (status !== 'D') {
      current = staged ? index.get(path) : diskEntry(root, path)
      if (!current) {
        if (!left && !staged && !change.untracked) continue
        throw new Error('File disappeared: ' + path + '. Run the analysis again')
      }
    }
    // A staged type change may already have been reverted on disk.
    const modes = [previous?.mode, current?.mode]
    if (current?.mode === '040000' && index.get(path)?.mode === '160000') modes.push('160000')
    const reason = modes.includes('160000') ? 'Submodule'
      : modes.includes('120000') ? 'Symlink'
      : modes.includes('040000') ? 'Directory or special file' : undefined
    if (reason) {
      warnings.push({ path, message: reason + ' skipped' })
      continue
    }
    try {
      const before = snapshot(root, oldPath, previous, left ? { kind: 'commit', oid: left } : { kind: 'empty' })
      const after = snapshot(root, path, current, { kind: staged ? 'index' : 'worktree' })
      if (before.binary || after.binary) warnings.push({ path, message: 'Binary file skipped' })
      else if (!(change.untracked && status === 'M' && before.exists && after.exists &&
        before.mode === after.mode && before.content === after.content)) {
        files.push({ ...change, mode, before, after })
      }
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw cause
      warnings.push({ path, message: 'Content is not valid UTF-8' })
    }
  }
  const exists = (path: string) => staged
    ? index.get(path)?.mode.startsWith('100') ?? false : isFile(root, path)
  if (mode.kind === 'working' && !files.length && !warnings.length && commit(root, 'HEAD^')) {
    notes.push('No uncommitted changes. To check committed changes, run cheatchk --base <ref>.')
  }
  return { root, files, warnings, notes, exists }
}
