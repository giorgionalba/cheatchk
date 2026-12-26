import { parseArgs } from 'node:util'
import type { DiffMode } from '../types.js'

export const help = `Usage: cheatchk [--staged | --base <ref>] [--format human|json] [--fail-on error|warning]

Defaults: working tree, human output, fail on errors.
  Local development   cheatchk --staged
  CI                  cheatchk --base origin/main --fail-on warning
  Coding agent        cheatchk --format json

  -h, --help          Show this help
  -v, --version       Show package version`

export function options(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      staged: { type: 'boolean' },
      base: { type: 'string' },
      format: { type: 'string', default: 'human' },
      'fail-on': { type: 'string', default: 'error' },
    },
  })
  const { base, staged, format, 'fail-on': failOn } = values
  if (base !== undefined && !base.trim()) throw new Error('--base requires a ref')
  if (staged && base) throw new Error('--staged and --base are mutually exclusive')
  if (format !== 'human' && format !== 'json') throw new Error('--format must be human or json')
  if (failOn !== 'error' && failOn !== 'warning') throw new Error('--fail-on must be error or warning')
  const mode: DiffMode = base ? { kind: 'base', ref: base } : staged ? { kind: 'staged' } : { kind: 'working' }
  return { mode, format, failOn, help: values.help, version: values.version } as const
}
