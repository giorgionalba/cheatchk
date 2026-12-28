import type { NeedsReviewItem } from '../types.js'
import { some } from './hint.js'
import { group } from './match.js'

const MAX_PER_FILE = 3

/**
 * Keeps the first three items of each kind in each file, by line. The last one tells how many
 * were left out and where they are, so that one noisy file cannot flood the reader.
 */
export function capPerFile(items: readonly NeedsReviewItem[]) {
  return [...group(items, item => JSON.stringify([item.path, item.kind])).values()].flatMap(same => {
    if (same.length <= MAX_PER_FILE) return same
    const sorted = [...same].sort((a, b) => a.line - b.line || (a.message < b.message ? -1 : a.message > b.message ? 1 : 0))
    const kept = sorted.slice(0, MAX_PER_FILE)
    const rest = sorted.slice(MAX_PER_FILE)
    const last = kept.pop()!
    const lines = [...new Set(rest.map(item => String(item.line)))]
    return [...kept, { ...last, message: `${last.message} (+${rest.length} more in this file)`,
      reviewHint: `${last.reviewHint} Also review line${lines.length === 1 ? '' : 's'} ${some(lines)}.` }]
  })
}
