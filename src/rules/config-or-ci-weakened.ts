import { basename } from 'node:path'
import type { Evidence, Finding } from '../types.js'
import { group } from './match.js'

interface Check {
  key: string
  evidence: Evidence
  threshold?: number
}

const runner = /^(?:(?:vitest|jest|playwright|cypress)\.config\..+|pyproject\.toml|pytest\.ini|tox\.ini|setup\.cfg|\.coveragerc|\.nycrc.*|nyc\.config\..+|\.?codecov\.ya?ml|makefile|\.gitlab-ci\.ya?ml)$/i
const workflow = /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/
const flags = /\|\|\s*true\b|;\s*true\b|--passWithNoTests\b(?![= ]false)|-DskipTests\b(?!=false)|-Dmaven\.test\.skip=true\b|--no-verify\b/g
const coverage = /(?:\b(lines|branches|functions|statements|fail_under|fail-under|target)["']?\s*[:=]|(--cov-fail-under)(?:=|\s))\s*["']?(\d+(?:\.\d+)?)/g

export function isConfig(path: string) {
  return workflow.test(path) || runner.test(basename(path)) || basename(path) === 'package.json'
}

function evidence(path: string, text: string, line: number): Evidence {
  return { path, text, range: { start: { line, column: 1 }, end: { line, column: text.length + 1 } } }
}

function commands(command: string, source: Evidence, scope: string): Check[] {
  const code = command.replace(/(?:^|\s)#.*$/, '')
  if (/^\s*echo\s+(['"]).*\1\s*$/.test(code)) return []
  return [...code.matchAll(flags)].map(match => ({
    key: scope + '/' + match[0].replace(/\s/g, ''), evidence: source,
  }))
}

function scripts(path: string, content: string): Check[] {
  let pkg
  try { pkg = JSON.parse(content) } catch { return [] }
  const result: Check[] = []
  const lines = content.split(/\r?\n/)
  for (const [key, value] of Object.entries(pkg?.scripts ?? {})) {
    if (typeof value !== 'string' || !/^(?:test|lint|typecheck|ci|check|coverage)(?:$|[:-])/i.test(key)) continue
    const index = lines.findIndex(line => line.includes(JSON.stringify(key)) && line.includes(JSON.stringify(value)))
    const source = evidence(path, lines[index] ?? lines[0]!, Math.max(index, 0) + 1)
    result.push(...commands(value, source, key))
    for (const match of value.matchAll(/--cov-fail-under(?:=|\s+)\s*(\d+(?:\.\d+)?)/g)) {
      result.push({ key: key + '/--cov-fail-under', threshold: Number(match[1]), evidence: source })
    }
    if (/^\s*(?:echo\b[^;&|]*|exit\s+0|true)\s*;?\s*$/.test(value)) {
      result.push({ key: key + '/no checks', evidence: source })
    }
  }
  return result
}

function checks(path: string, content: string): Check[] {
  if (basename(path) === 'package.json') return scripts(path, content)
  const actions = workflow.test(path)
  if (!isConfig(path)) return []
  const result: Check[] = []
  let block = -1
  let jobs = -1
  let jobIndent = -1
  let scope = ''
  for (const [i, text] of content.split(/\r?\n/).entries()) {
    const source = evidence(path, text, i + 1)
    const code = text.replace(/(?:^|\s)(?:#|\/\/).*$/, '').trim()
    if (!code || code.startsWith('/*') || code.startsWith('*')) continue
    let command = code
    if (actions) {
      const indent = text.search(/\S/)
      if (indent <= block) block = -1
      if (code === 'jobs:') jobs = indent
      else if (jobs >= 0 && indent > jobs && /^(?:[\w-]+):$/.test(code)) {
        if (jobIndent < 0) jobIndent = indent
        if (indent === jobIndent) scope = code
      }
      if (block < 0) {
        if (/^(?:-\s*)?continue-on-error\s*:\s*true\s*$/i.test(code)) {
          result.push({ key: scope + 'continue-on-error', evidence: source })
        }
        const run = /^(?:-\s*)?run:\s*(.*)$/.exec(code)
        if (!run) continue
        command = run[1]!
        if (/^[|>][-+]?$/.test(command)) block = indent + (code.startsWith('-') ? 2 : 0)
      }
    }
    result.push(...commands(command, source, scope))
    if (/\bpassWithNoTests["']?\s*[:=]\s*true\b/.test(command)) {
      result.push({ key: scope + '/passWithNoTests', evidence: source })
    }
    for (const match of command.matchAll(coverage)) {
      const metric = match[1] ?? match[2]
      if (metric === 'target' && !/codecov/.test(path)) continue
      result.push({ key: scope + '/' + metric, threshold: Number(match[3]), evidence: source })
    }
  }
  return result
}

export function configOrCiWeakened(oldPath: string, path: string, before: string, after: string): Finding[] {
  const old = group(checks(oldPath, before), c => c.key)
  const findings: Finding[] = []
  for (const [key, changes] of group(checks(path, after), c => c.key)) {
    const baseline = old.get(key) ?? []
    const introduced = changes.filter(change => {
      const index = baseline.findIndex(c => c.threshold === change.threshold)
      if (index < 0) return true
      baseline.splice(index, 1)
      return false
    })
    for (const change of introduced) {
      const prior = baseline.shift()
      if (change.threshold !== undefined && (prior?.threshold === undefined || change.threshold >= prior.threshold)) continue
      findings.push({ rule: 'CONFIG_OR_CI_WEAKENED', severity: 'error', path,
        line: change.evidence.range.start.line, after: change.evidence,
        ...(prior && { before: prior.evidence }), message: change.threshold === undefined
          ? 'Added CI bypass: ' + key : `Lowered the ${key} threshold from ${prior?.threshold} to ${change.threshold}`,
        reviewHint: change.threshold === undefined
          ? 'Confirm a failing check still fails the run: this change can hide its result.'
          : `Find what lowered coverage below ${prior?.threshold} and confirm no needed test is missing.` })
    }
  }
  return findings
}
