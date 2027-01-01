#!/usr/bin/env node
import { createRequire } from 'node:module'
import { defaultAdapters } from './adapters/registry.js'
import { help, options } from './cli/options.js'
import { human, report } from './cli/report.js'
import { readDiff } from './git.js'
import { runRules } from './rules/index.js'

async function main() {
  const args = options(process.argv.slice(2))
  if (args.help) return console.log(help)
  if (args.version) return console.log(createRequire(import.meta.url)('../package.json').version)

  const { files, warnings, notes, exists } = readDiff(process.cwd(), args.mode)
  for (const note of notes) console.error('cheatchk: ' + note)
  const result = report(await runRules(files, defaultAdapters(), exists), warnings)
  console.log(args.format === 'json' ? JSON.stringify(result) : human(result))
  if (result.summary.errors || (args.failOn === 'warning' && result.summary.warnings)) {
    process.exitCode = 1
  }
}

main().catch(error => {
  console.error(`cheatchk: ${error instanceof Error ? error.message : error}\nRun cheatchk --help for usage.`)
  process.exitCode = 2
})
