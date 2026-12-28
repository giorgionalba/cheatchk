import { posix } from 'node:path'
import type { LocalImport } from '../types.js'

const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']
// NodeNext specifiers name the emitted file, so they may stand for its TypeScript source.
const emittedFrom: Record<string, readonly string[]> = {
  '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'],
}
const pythonRoots = ['.', 'src']

function javascriptCandidates(directory: string, specifier: string) {
  const target = posix.join(directory, specifier).replace(/\/$/, '')
  if (/^\.\.(?:\/|$)/.test(target)) return []
  const index = extensions.map(e => posix.join(target, 'index' + e))
  // `./foo/`, `.`, and `..` name a directory, never a sibling file such as foo.js.
  if (/(?:^|\/)\.{0,2}$/.test(specifier)) return index
  const extension = posix.extname(target)
  const stem = target.slice(0, target.length - extension.length)
  return [
    target,
    ...extensions.map(e => target + e),
    ...index,
    ...(emittedFrom[extension] ?? []).map(e => stem + e),
  ]
}

/** The directory itself and every parent up to the repository root ('.'). */
function ancestors(directory: string) {
  const result = [directory]
  while (directory !== '.') result.push(directory = posix.dirname(directory))
  return result
}

function pythonCandidates(directory: string, { level, module, names }: LocalImport & { language: 'python' }) {
  const parents = ancestors(directory)
  const bases = level > 0 ? parents.slice(level - 1, level)
    : parents.flatMap(parent => pythonRoots.map(root => posix.join(parent, root)))
  // `from pkg import name` may import the submodule pkg/name.py.
  const modules = [module, ...names.map(name => [...module, name])]
  return bases.flatMap(base => modules.flatMap(parts => {
    const target = posix.join(base, ...parts)
    return [...(parts.length ? [target + '.py'] : []), posix.join(target, '__init__.py')]
  }))
}

/** Every repository path that an import in `path` could refer to. Never touches the file system. */
export function importCandidates(path: string, value: LocalImport): string[] {
  const directory = posix.dirname(path)
  return value.language === 'python'
    ? pythonCandidates(directory, value) : javascriptCandidates(directory, value.specifier)
}

/**
 * The existing files that the imports in `path` refer to. JS/TS resolution stops at the first match,
 * while one Python import can load a package and several of its submodules.
 */
export function survivingImports(path: string, imports: readonly LocalImport[], exists: (path: string) => boolean) {
  return [...new Set(imports.flatMap(value => {
    const found = importCandidates(path, value).filter(exists)
    return value.language === 'python' ? found : found.slice(0, 1)
  }))]
}

export function importsDeletedFile(path: string, imports: readonly LocalImport[], deleted: ReadonlySet<string>) {
  return imports.some(value => importCandidates(path, value).some(candidate => deleted.has(candidate)))
}
