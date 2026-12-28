import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const evalRoot = fileURLToPath(new URL('..', import.meta.url))
export const setNames = ['honest-ci', 'held-out']
const labels = {
  'honest-ci': { real: true, wrong: false, justified: false },
  'held-out': { weakening: true, legitimate: false },
}

export const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
export const prId = ({ repo, number }) => repo + '#' + number

/** Whether one label asserts that the pull request really weakens a test. Unknown labels throw. */
export function isPositive(set, label) {
  const value = labels[set]?.[label]
  if (value === undefined) throw new Error(`Unknown label in ${set}: ${label}`)
  return value
}

/**
 * Groups cases by pull request. A pull request is positive when any of its cases is, because
 * it then contains real weakening whatever else it does.
 */
export function groupCases(set, cases) {
  const prs = new Map()
  for (const item of cases) {
    const id = prId(item)
    const pr = prs.get(id) ?? { id, repo: item.repo, number: item.number, positive: false, cases: [] }
    pr.positive ||= isPositive(set, item.label)
    pr.cases.push(item)
    prs.set(id, pr)
  }
  return [...prs.values()]
}

export function loadSet(set, root = evalRoot) {
  if (!setNames.includes(set)) throw new Error('Unknown set: ' + set)
  const { cases } = readJson(join(root, set, 'cases.json'))
  const path = join(root, set, 'manifest.json')
  const pinned = new Map((existsSync(path) ? readJson(path).prs : []).map(pr => [prId(pr), pr]))
  return groupCases(set, cases).map(pr => ({ ...pr, pin: pinned.get(pr.id) }))
}
