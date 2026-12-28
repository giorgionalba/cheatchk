#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { runCli } from './lib/cheatchk.mjs'
import { gitText, pool } from './lib/git.mjs'
import { caseRows, reviewCounts, scores } from './lib/metrics.mjs'
import { ensureBlobs, materialize } from './lib/repo.mjs'
import { markdown } from './lib/report.mjs'
import { evalRoot, isPositive, loadSet, readJson, setNames } from './lib/sets.mjs'

const usage = `Usage: node eval/run.mjs --out <path.json> [options]

  --out <path.json>   Where to write results. A .md report is written next to it.
                      Existing files are never overwritten.
  --set <name>        honest-ci (default), held-out, or all.
                      held-out is for final validation only. Never tune rules on it.
  --rev <commit>      Fail unless src/ and the build inputs match this commit.
  --cli <path>        CLI to run (default: dist/cli.js in this checkout)
  --cache <dir>       Upstream blobs (default: eval/.cache)
  --offline           Never use the network. Uncached pull requests count as failed.
  -h, --help          Show this help`

const repoRoot = resolve(evalRoot, '..')
const buildInputs = ['src', 'package.json', 'package-lock.json', 'tsconfig.json']

function options() {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, set: { type: 'string', default: 'honest-ci' }, rev: { type: 'string' },
    cli: { type: 'string', default: join(repoRoot, 'dist/cli.js') },
    cache: { type: 'string', default: join(evalRoot, '.cache') },
    offline: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) return values
  if (!values.out?.endsWith('.json')) throw new Error('--out must name a .json file\n\n' + usage)
  if (values.set !== 'all' && !setNames.includes(values.set)) throw new Error('Unknown --set: ' + values.set)
  const cli = resolve(values.cli)
  if (!existsSync(cli)) throw new Error('No CLI at ' + cli + '. Run npm run build first')
  const out = resolve(values.out)
  const report = out.slice(0, -'.json'.length) + '.md'
  for (const path of [out, report]) if (existsSync(path)) throw new Error('Refusing to overwrite ' + path)
  return { ...values, cli, cache: resolve(values.cache), out, report, sets: values.set === 'all' ? setNames : [values.set] }
}

function checkRevision(rev) {
  const commit = gitText(repoRoot, ['rev-parse', '--verify', '--end-of-options', rev + '^{commit}'])
  const changed = gitText(repoRoot, ['diff', '--name-only', commit, '--', ...buildInputs])
  const added = gitText(repoRoot, ['ls-files', '--others', '--', 'src'])
  if (changed || added) throw new Error(`The checkout differs from ${rev}:\n${changed}\n${added}`)
  return commit
}

/** Identifies the build that ran, whatever commit is checked out. */
function digest(cli) {
  const directory = dirname(cli)
  const hash = createHash('sha256')
  for (const path of readdirSync(directory, { recursive: true, encoding: 'utf8' }).filter(p => p.endsWith('.js')).sort()) {
    hash.update(path + '\0').update(readFileSync(join(directory, path))).update('\0')
  }
  return hash.digest('hex')
}

async function evaluate(pr, { cli, cache, offline }) {
  const result = { id: pr.id, positive: pr.positive, labels: pr.cases.map(c => c.label) }
  let dir
  try {
    if (!pr.pin) throw new Error('Not in the manifest')
    dir = materialize(await ensureBlobs(cache, pr.pin, { offline }), pr.pin.files)
    return { ...result, status: 'ok', changedPaths: pr.pin.files.length, ...await runCli(cli, dir) }
  } catch (error) {
    return { ...result, status: 'failed', error: error.message }
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
}

async function main() {
  const args = options()
  if (args.help) return console.log(usage)
  const commit = args.rev && checkRevision(args.rev)
  mkdirSync(args.cache, { recursive: true })
  const output = {
    cheatchk: { ...(commit && { commit }), distSha256: digest(args.cli) },
    environment: { node: process.version, git: gitText(repoRoot, ['--version']) },
    sets: {},
  }
  for (const set of args.sets) {
    const prs = loadSet(set)
    const results = await pool(prs, Math.min(8, availableParallelism()), pr => evaluate(pr, args))
    const joined = results.map((result, i) => ({ ...result, cases: prs[i].cases, renames: prs[i].pin?.renames }))
    const summary = {
      prs: results.length, positives: results.filter(r => r.positive).length,
      reconstructed: results.filter(r => r.status === 'ok').length,
      failed: results.filter(r => r.status !== 'ok').map(r => r.id),
      byPullRequest: scores(results), needsReview: reviewCounts(results),
    }
    if (set === 'honest-ci') {
      const rows = caseRows(set, joined, isPositive)
      summary.byCase = scores(rows)
      summary.previousPartial = scores(previousRows(prs))
      output.sets[set] = { summary, cases: rows, results }
    } else output.sets[set] = { summary, results }
  }
  mkdirSync(dirname(args.out), { recursive: true })
  writeFileSync(args.out, JSON.stringify(output, null, 1) + '\n', { flag: 'wx' })
  writeFileSync(args.report, markdown(output), { flag: 'wx' })
  console.log(`Wrote ${args.out}\nWrote ${args.report}`)
  const failed = Object.values(output.sets).flatMap(s => s.summary.failed)
  if (failed.length) {
    console.error('Not evaluated, and excluded from the rates: ' + failed.join(', '))
    process.exitCode = 1
  }
}

/** The earlier evaluation, one row per case, from its recorded finding counts. */
function previousRows(prs) {
  const previous = new Map(readJson(join(evalRoot, 'honest-ci/previous-partial.json')).cases.map(c => [c.flag, c]))
  return prs.flatMap(pr => pr.cases).map(item => {
    const { errors, warnings } = previous.get(item.flag)
    return { positive: isPositive('honest-ci', item.label), status: 'ok',
      flagged: { error: errors > 0, warning: errors + warnings > 0 } }
  })
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 2
})
