import type { FileDiff, FileSnapshot } from '../../src/types.js'
import { defaultAdapters } from '../../src/adapters/registry.js'
import { runRules } from '../../src/rules/index.js'

function snapshot(content: string | null): FileSnapshot {
  return content === null ? { exists: false, binary: false, origin: { kind: 'empty' } }
    : { exists: true, binary: false, mode: '100644', origin: { kind: 'worktree' }, content }
}

export function diff(path: string, before: string | null, after: string | null): FileDiff {
  return { path, before: snapshot(before), after: snapshot(after), untracked: false,
    mode: { kind: 'working' }, status: before === null ? 'A' : after === null ? 'D' : 'M' }
}

export async function analyze(...files: FileDiff[]) {
  return (await runRules(files, defaultAdapters())).findings
}

export async function needsReview(...files: FileDiff[]) {
  return (await runRules(files, defaultAdapters())).needsReview
}
