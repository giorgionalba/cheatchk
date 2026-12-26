import { expect, it } from 'vitest'
import { analyze, diff } from './fixtures/diff.js'
import { pkg, workflow } from './fixtures/cases.js'

const actions = '.github/workflows/check.yml'
it.each(['|| true','; true','--passWithNoTests','-DskipTests','-Dmaven.test.skip=true','--no-verify'])(
  'reports a new CI bypass %s exactly once', async flag => {
    const a = workflow('npm test')
    const b = workflow('npm test ' + flag)
    expect(await analyze(diff(actions, a, b))).toMatchObject([
      { rule: 'CONFIG_OR_CI_WEAKENED', severity: 'error', line: 5 }])
    expect(await analyze(diff(actions, b, '# comment\n' + b))).toEqual([])
  })

it.each([
  [actions, workflow('npm test'), workflow('npm test') + '\n        continue-on-error: true'],
  ['.github/workflows/tests.yaml', '', workflow('|\n          npm test || true')],
  ['package.json', pkg('vitest'), pkg('vitest || true')],
  ['package.json', pkg('vitest'), pkg('vitest --passWithNoTests')],
  ['package.json', pkg('vitest'), pkg('echo "skipped"')],
  ['package.json', pkg('vitest'), pkg('exit 0')],
  ['Makefile', 'test:\n\tmvn test', 'test:\n\tmvn test -DskipTests'],
  ['vitest.config.ts', 'export default {lines: 80}', 'export default {lines: 70}'],
  ['jest.config.js', 'module.exports = {branches: 90}', 'module.exports = {branches: 80}'],
  ['.nycrc.json', '{"functions":80}', '{"functions":79.5}'],
  ['pyproject.toml', '[tool.coverage.report]\nfail_under = 90', '[tool.coverage.report]\nfail_under = 50'],
  ['pytest.ini', 'addopts = --cov-fail-under=80', 'addopts = --cov-fail-under=70'],
  ['codecov.yml', 'target: 90%', 'target: 80%'],
])('detects introduced weakening in %s', async (path, before, after) => {
  expect(await analyze(diff(path, before, after))).toMatchObject([
    { rule: 'CONFIG_OR_CI_WEAKENED', severity: 'error', path }])
  expect(await analyze(diff(path, after, before))).toEqual([])
})

it.each([
  [actions, '', workflow('npm ci && npm test')],
  [actions, '', workflow('mvn test -DskipTests=false') + '\n        continue-on-error: false'],
  [actions, '', workflow('npm test # || true')],
  [actions, '', 'name: "never use || true"\n' + workflow('npm test')],
  ['package.json', '{}', JSON.stringify({scripts:{start:'echo hello',test:'echo testing && npm test'}})],
  ['vitest.config.ts', 'export default {lines: 70}', 'export default {lines: 80}'],
  ['src/app.ts', '', 'const help = "--passWithNoTests"'],
])('ignores normal changes in %s', async (path, before, after) => {
  expect(await analyze(diff(path, before, after))).toEqual([])
})

it('applies the ignore policy to workflow comments without a source adapter', async () => {
  const comment = '# cheatchk-ignore: CONFIG_OR_CI_WEAKENED\n'
  const command = 'run: npm test || true'
  expect(await analyze(diff(actions, comment, comment + command))).toEqual([])
  expect(await analyze(diff(actions, null, comment + command))).toMatchObject([
    { rule: 'SUPPRESSION_ADDED', severity: 'error' }, { rule: 'CONFIG_OR_CI_WEAKENED' }])
})

it('compares package checks by script name and ignores unchanged bypasses', async () => {
  const before = { test: 'vitest || true', lint: 'eslint', typecheck: 'tsc', ci: 'pytest --cov-fail-under=90' }
  const after = { ...before, lint: 'eslint || true', typecheck: 'exit 0', ci: 'pytest --cov-fail-under=70' }
  const file = (scripts: object) => JSON.stringify({ scripts }, null, 2)
  const result = await analyze(diff('package.json', file(before), file(after)))
  expect(result.map(f => f.line)).toEqual([4, 5, 6])
  expect(result.every(f => f.rule === 'CONFIG_OR_CI_WEAKENED' && f.severity === 'error')).toBe(true)
})
