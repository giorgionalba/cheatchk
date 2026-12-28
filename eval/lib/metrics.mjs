export const thresholds = ['error', 'warning']

const ratio = (n, d) => (d ? n / d : null)

/** Counts outcomes. Rows that failed to run are counted as `failed`, never as clean. */
export function score(rows, threshold) {
  const counts = { tp: 0, fp: 0, tn: 0, fn: 0, failed: 0 }
  for (const row of rows) {
    if (row.status !== 'ok') counts.failed++
    else if (row.flagged[threshold]) counts[row.positive ? 'tp' : 'fp']++
    else counts[row.positive ? 'fn' : 'tn']++
  }
  const { tp, fp, tn, fn } = counts
  return { ...counts, recall: ratio(tp, tp + fn), fpRate: ratio(fp, fp + tn), precision: ratio(tp, tp + fp) }
}

export const scores = rows => Object.fromEntries(thresholds.map(t => [t, score(rows, t)]))

export const flaggedBy = findings => ({
  error: findings.some(f => f.severity === 'error'),
  warning: findings.length > 0,
})

/**
 * One row per case. Each case uses only findings in its own files, still computed with the whole
 * pull request as context. `renames` lets a file match under its old or new path.
 */
export function caseRows(set, prs, isPositive) {
  return prs.flatMap(pr => pr.cases.map(item => {
    const paths = new Set(item.files.flatMap(file => [file, ...(pr.renames ?? [])
      .filter(pair => pair.includes(file)).flat()]))
    return {
      flag: item.flag, id: pr.id, label: item.label, positive: isPositive(set, item.label), status: pr.status,
      ...(pr.status === 'ok' && { flagged: flaggedBy(pr.findings.filter(f => paths.has(f.path))) }),
    }
  }))
}

/**
 * Counts `needsReview`: items in the report's list, plus findings marked `true`. Returns null for a CLI that never emits `needsReview`, so that
 * "not supported" is not confused with "nothing to review".
 */
export function reviewCounts(prs) {
  const marked = prs.filter(pr => pr.status === 'ok').map(pr => ({
    values: [...pr.findings.map(f => f.needsReview), pr.needsReview].filter(v => v !== undefined),
    items: pr.findings.filter(f => f.needsReview === true).length + (pr.needsReview?.length ?? 0),
    positive: pr.positive,
  }))
  if (!marked.some(m => m.values.length)) return null
  return {
    items: marked.reduce((sum, m) => sum + m.items, 0),
    prs: marked.filter(m => m.items).length,
    positivePrs: marked.filter(m => m.items && m.positive).length,
    negativePrs: marked.filter(m => m.items && !m.positive).length,
  }
}
