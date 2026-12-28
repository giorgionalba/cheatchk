import { run } from './git.mjs'
import { flaggedBy, thresholds } from './metrics.mjs'

/** Runs the real CLI at both thresholds and checks its exit codes against its own report. */
export async function runCli(cli, dir) {
  return interpret(await Promise.all(thresholds.map(threshold => run(process.execPath,
    [cli, '--base', 'base', '--format', 'json', '--fail-on', threshold],
    { cwd: dir, timeout: 300_000 }))))
}

/** Drops `before` and `after`, which quote upstream source. Unknown fields are kept. */
const slim = ({ before, after, ...finding }) => finding

export function interpret(runs) {
  for (const [i, run] of runs.entries()) {
    if (run.status !== 0 && run.status !== 1) {
      throw new Error(`cheatchk exited with ${run.status ?? run.signal} at ${thresholds[i]}: ${run.stderr.trim()}`)
    }
  }
  if (runs[0].stdout !== runs[1].stdout) throw new Error('The report changed between thresholds')
  const report = JSON.parse(runs[0].stdout)
  const flagged = flaggedBy(report.findings)
  const exitCodes = Object.fromEntries(thresholds.map((t, i) => [t, runs[i].status]))
  for (const t of thresholds) {
    if (exitCodes[t] !== Number(flagged[t])) {
      throw new Error(`Exit code ${exitCodes[t]} contradicts the findings at ${t}`)
    }
  }
  return {
    flagged, exitCodes, findings: report.findings.map(slim), gitWarnings: report.warnings,
    ...(report.needsReview !== undefined && { needsReview: report.needsReview }),
  }
}
