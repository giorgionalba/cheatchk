import { execFileSync, spawn } from 'node:child_process'

const identity = { name: 'cheatchk-eval', email: 'eval@example.invalid', date: '2000-01-01T00:00:00Z' }

/** Ignores the user's Git configuration, hooks, and any repository inherited from the environment. */
export function isolatedEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return {
    ...env, LC_ALL: 'C', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email, GIT_AUTHOR_DATE: identity.date,
    GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email, GIT_COMMITTER_DATE: identity.date,
    ...extra,
  }
}

/** Runs Git without a shell and returns raw bytes. */
export function git(cwd, args, options = {}) {
  return execFileSync('git', args, {
    cwd, env: isolatedEnv(), maxBuffer: 512 * 1024 * 1024, stdio: 'pipe', ...options,
  })
}

/** Runs a program without blocking, for network calls and the CLI. Never rejects on a nonzero status. */
export function run(command, args, { input = '', timeout = 600_000, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: isolatedEnv(), stdio: 'pipe', timeout, ...options })
    const stdout = []
    const stderr = []
    child.stdout.on('data', data => stdout.push(data))
    child.stderr.on('data', data => stderr.push(data))
    child.stdin.on('error', () => {}) // The exit status reports a child that stops reading early.
    child.on('error', reject)
    child.on('close', (status, signal) => resolve({
      status, signal, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8'),
    }))
    child.stdin.end(input)
  })
}

export async function runOk(command, args, options) {
  const result = await run(command, args, options)
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0]} failed (${result.status ?? result.signal}): ${result.stderr.trim()}`)
  }
  return result.stdout
}

/** Maps with bounded concurrency and keeps the input order. */
export async function pool(items, limit, work) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index])
    }
  }))
  return results
}

export const gitText = (cwd, args, options) => git(cwd, args, options).toString('utf8').trim()

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const absent = '000000'

/** Parses `git diff --raw -z --no-renames`. A side that does not exist is null. */
export function parseRaw(buffer) {
  const fields = utf8.decode(buffer).split('\0')
  if (fields.pop() !== '') throw new Error('Truncated git diff output')
  const files = []
  for (let i = 0; i < fields.length; i += 2) {
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([AMDT])$/.exec(fields[i])
    if (!match || !fields[i + 1]) throw new Error('Unexpected git diff record: ' + fields[i])
    const [, oldMode, newMode, oldOid, newOid] = match
    files.push({
      path: fields[i + 1],
      before: oldMode === absent ? null : oldMode + ' ' + oldOid,
      after: newMode === absent ? null : newMode + ' ' + newOid,
    })
  }
  return files
}
