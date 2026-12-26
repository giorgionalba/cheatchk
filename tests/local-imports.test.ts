import { expect, it } from 'vitest'
import { javascript } from '../src/adapters/javascript.js'
import { python } from '../src/adapters/python.js'
import { importCandidates } from '../src/rules/local-imports.js'
import type { LanguageAdapter, LocalImport } from '../src/types.js'

async function imports(adapter: LanguageAdapter, path: string, content: string) {
  const file = await adapter.parse({ path, content })
  try { return file.localImports() } finally { file.dispose() }
}

const from = (specifier: string): LocalImport => ({ language: 'javascript', specifier })
const module = (level: number, name: string, ...names: string[]): LocalImport =>
  ({ language: 'python', level, module: name ? name.split('.') : [], names })

it.each([
  ['static import', "import { a } from './a'", './a'],
  ['parent import', "import a from '../src/a.js'", '../src/a.js'],
  ['side-effect import', "import './setup'", './setup'],
  ['type import', "import type { A } from './a'", './a'],
  ['import assignment', "import a = require('./a')", './a'],
  ['named re-export', "export { a } from './a'", './a'],
  ['star re-export', "export * from './a'", './a'],
  ['dynamic import', "it('x', async () => { await import('./a') })", './a'],
  ['template import', 'await import(`./a`)', './a'],
  ['require', "const { a } = require('./a')", './a'],
  ['directory import', "import a from '..'", '..'],
  ['parenthesized require', "const a = require(('./a'))", './a'],
  ['parenthesized dynamic import', "await import((('./a.js')))", './a.js'],
])('extracts a JS/TS %s', async (_, source, specifier) => {
  expect(await imports(javascript, 'x.test.ts', source)).toEqual([from(specifier)])
})

it('extracts CommonJS requires from plain JavaScript', async () => {
  expect(await imports(javascript, 'x.test.js', "const a = require('./a')")).toEqual([from('./a')])
})

it.each([
  "import { it } from 'vitest'", "import a from '@scope/a'", "import a from '.hidden'",
  "require('node:fs')", 'import(name)', 'import(`./${name}`)', "load('./a')", "const a = './a'",
  "// import a from './a'", 'export const a = 1',
])('ignores %s', async source => {
  expect(await imports(javascript, 'x.test.ts', source)).toEqual([])
})

it.each([
  ['from .foo import x', [module(1, 'foo', 'x')]],
  ['from ..bar.baz import y as z', [module(2, 'bar.baz', 'y')]],
  ['from . import a, b', [module(1, '', 'a', 'b')]],
  ['from ... import a', [module(3, '', 'a')]],
  ['import pkg.mod', [module(0, 'pkg.mod')]],
  ['import a, pkg.mod as m', [module(0, 'a'), module(0, 'pkg.mod')]],
  ['from pkg.mod import (x, y)', [module(0, 'pkg.mod', 'x', 'y')]],
  ['from pkg import *', [module(0, 'pkg')]],
  ['def test_a():\n    from pkg import mod', [module(0, 'pkg', 'mod')]],
  ['from __future__ import annotations', []],
  ['# import pkg', []],
])('extracts Python imports from %s', async (source, expected) => {
  expect(await imports(python, 'test_x.py', source)).toEqual(expected)
})

it.each([
  ['./a', 'tests/a.ts'], ['./a', 'tests/a.cjs'], ['./a', 'tests/a/index.tsx'], ['../src/a', 'src/a.mts'],
  ['../src/a.js', 'src/a.js'], ['../src/a.js', 'src/a.ts'], ['../src/a.js', 'src/a.tsx'],
  ['../src/a.jsx', 'src/a.tsx'], ['../src/a.mjs', 'src/a.mts'], ['../src/a.cjs', 'src/a.cts'],
  ['../src/a.service', 'src/a.service.ts'], ['..', 'index.ts'], ['./', 'tests/index.js'],
])('resolves JS/TS %s to %s', (specifier, target) => {
  expect(importCandidates('tests/x.test.ts', from(specifier))).toContain(target)
})

it.each([
  ['./foo/', 'tests/foo/index'], ['../src/foo.js/', 'src/foo.js/index'],
  ['.', 'tests/index'], ['..', 'index'], ['./foo/..', 'tests/index'], ['./foo/.', 'tests/foo/index'],
])('resolves the directory-only specifier %s to index files alone', (specifier, stem) => {
  expect(importCandidates('tests/x.test.ts', from(specifier))).toEqual(
    ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'].map(e => stem + e))
})

it('does not resolve JS/TS imports to siblings or outside the repository', () => {
  expect(importCandidates('tests/x.test.ts', from('../src/a'))).not.toContain('src/ab.ts')
  expect(importCandidates('tests/x.test.ts', from('../src/a.mjs'))).not.toContain('src/a.ts')
  expect(importCandidates('tests/x.test.ts', from('../../a'))).toEqual([])
  expect(importCandidates('x.test.ts', from('..'))).toEqual([])
})

it.each([
  ['pkg/tests/test_x.py', module(1, 'foo', 'x'), 'pkg/tests/foo.py'],
  ['pkg/tests/test_x.py', module(2, 'bar', 'y'), 'pkg/bar.py'],
  ['pkg/tests/test_x.py', module(2, 'bar', 'y'), 'pkg/bar/__init__.py'],
  ['pkg/tests/test_x.py', module(2, 'bar', 'y'), 'pkg/bar/y.py'],
  ['pkg/tests/test_x.py', module(1, '', 'z'), 'pkg/tests/z.py'],
  ['tests/test_x.py', module(0, 'pkg.mod'), 'pkg/mod.py'],
  ['tests/test_x.py', module(0, 'pkg.mod'), 'src/pkg/mod/__init__.py'],
  ['tests/test_x.py', module(0, 'pkg', 'mod'), 'src/pkg/mod.py'],
  ['tests/test_x.py', module(0, 'helpers'), 'tests/helpers.py'],
  ['services/api/tests/test_x.py', module(0, 'pkg.mod'), 'services/api/src/pkg/mod.py'],
  ['services/api/tests/test_x.py', module(0, 'pkg.mod'), 'services/api/pkg/mod.py'],
])('resolves Python imports in %s', (path, value, target) => {
  expect(importCandidates(path, value)).toContain(target)
})

it('does not resolve Python relative imports against other roots or outside the repository', () => {
  expect(importCandidates('pkg/tests/test_x.py', module(1, 'foo'))).toEqual([
    'pkg/tests/foo.py', 'pkg/tests/foo/__init__.py'])
  expect(importCandidates('tests/test_x.py', module(3, 'foo'))).toEqual([])
  expect(importCandidates('tests/test_x.py', module(0, 'pkg.mod'))).not.toContain('pkg.py')
})
