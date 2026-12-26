# Block 1 · cheatchk design

**Awaiting Giorgio's approval.** This block defines the contract between Git, the adapters, and six rules. The first release covers JS/JSX, TS/TSX, and Python. Go and Rust will serve as extensibility checks. This block makes no code or dependency changes.

## WASM compatibility

I recommend **D1 B**. Keep `web-tree-sitter@0.27.3` and load WASM files from the official packages. In this checkout, I confirmed that `Parser.init()` succeeds and `Language.load()` fails for JavaScript, TypeScript, TSX, Python, Go, and Rust from `tree-sitter-wasms@0.1.13`. The `getDylinkMetadata` reader requires the first custom section to be named `dylink.0`. Loading fails before the runtime can check the grammar ABI.

The team's earlier tests showed that the bundle works with runtime 0.25.10 and the official WASM files load and parse with 0.27.3 (ABI 14–15). For v1, use `tree-sitter-javascript@0.25.0` (including JSX), `tree-sitter-typescript@0.23.2` (separate TS and TSX files), and `tree-sitter-python@0.25.0`. Leave Go 0.25.0 and Rust 0.24.0 out of the initial installation.

I verified the `declare module 'web-tree-sitter'` declaration and named exports in `node_modules/web-tree-sitter/web-tree-sitter.d.ts`. The internal loader would initialize `Parser` once, resolve each asset from its installed package, and cache the promise returned by `Language.load(string | URL | Uint8Array)` for each grammar. Since `parse` can return `null`, surface load and parse failures explicitly. Returning an empty test list would hide them. Adapters copy `Node.text` and positions into domain objects before releasing the tree.

## Proposed contract for `src/types.ts`

```ts
export type ChangeStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U'
export type DiffMode =
  | { kind: 'working' }
  | { kind: 'staged' }
  | { kind: 'base'; ref: string }

export type Origin =
  | { kind: 'commit'; oid: string }
  | { kind: 'index' }
  | { kind: 'worktree' }
  | { kind: 'empty' }

export type FileMode = '100644' | '100755' | '120000' | '160000' | '040000'
export type FileSnapshot = { origin: Origin } & (
  | { exists: false; binary: false }
  | { exists: true; mode: FileMode; hash?: string } & (
      | { binary: true }
      | { binary: false; content: string }
    )
)

export type FileDiff = {
  mode: DiffMode
  path: string
  before: FileSnapshot
  after: FileSnapshot
  untracked: boolean
} & (
  | { status: 'R' | 'C'; oldPath: string; similarity: number }
  | { status: Exclude<ChangeStatus, 'R' | 'C'> }
)

export interface Position { line: number; column: number }
export interface SourceRange { start: Position; end: Position }
export interface Fragment { text: string; range: SourceRange }
export interface Expression extends Fragment { normalized: string }
export type AssertionKind =
  | 'equality' | 'truthy' | 'throws' | 'snapshot' | 'contains'
  | 'comparison' | 'type' | 'other'

export interface Assertion extends Fragment {
  kind: AssertionKind
  matcher: string
  negated: boolean
  actual?: Expression
  expected: readonly Expression[]
  strength: { family: string; rank: number } | null
}

export type Modifier = 'skip' | 'only' | 'todo'
export interface TestBlock extends Fragment {
  id: string
  name: string
  suites: readonly string[]
  fullName: string
  body: Fragment | null
  bodyFingerprint?: string
  assertions: readonly Assertion[]
  modifiers: readonly Modifier[]
  parameters?: { source: Fragment; caseKey?: string }
}

export type RuleId =
  | 'SKIP_ADDED' | 'TEST_DELETED' | 'ASSERTS_REMOVED'
  | 'ASSERT_WEAKENED' | 'SUPPRESSION_ADDED' | 'EMPTY_CATCH'
export type Severity = 'info' | 'warning' | 'error'
export interface Evidence extends Fragment { path: string }
export interface Finding {
  rule: RuleId
  severity: Severity
  path: string
  line: number
  message: string
  before?: Evidence
  after?: Evidence
  confidence?: number
}

export interface Grammar {
  packageName: string
  wasmFile: string
}
export interface SourceFile { path: string; content: string }
export interface Suppression extends Fragment {
  directive: string
  target: string
}
export interface ParsedFile {
  isTestFile(): boolean
  extractTests(): readonly TestBlock[]
  extractAssertions(scope: SourceRange): readonly Assertion[]
  suppressions(): readonly Suppression[]
  emptyCatches(): readonly Fragment[]
  normalizeExpression(scope: SourceRange): string
  dispose(): void
}
export interface LanguageAdapter {
  id: string
  extensions: readonly string[]
  grammarFor(path: string): Grammar
  parse(file: SourceFile): Promise<ParsedFile>
  addedSuppressions(
    before: readonly Suppression[],
    after: readonly Suppression[]
  ): readonly Suppression[]
}
```

- `DiffMode` selects the endpoints. `Origin` identifies the actual source. `FileSnapshot` distinguishes missing files, binary files, and empty text. When known, `hash` holds the blob OID. Only R/C changes require a previous path and a similarity score from 0 to 100. Filter out skipped entries and issue warnings before passing files to the engine.
- `Position` uses one-based lines and columns. Columns count UTF-16 units. The end of a `SourceRange` is exclusive. Adapters convert zero-based rows. `Fragment` retains the original text. `Expression` adds a comparable form that preserves literals, order, and operators.
- `TestBlock.id` is local to a snapshot and distinguishes duplicates by occurrence. `fullName` includes suites in order. Effective modifiers include inherited ones. A todo may lack a body. Record parameterization without executing repository expressions.
- `Assertion` preserves the matcher and polarity. Within an adapter-defined family, higher ranks mean stricter constraints. A value of `null` indicates an unknown relationship.
- A `Finding` points to the new side when new evidence exists and to the old side for deletions. Include at least one piece of evidence. Optional confidence ranges from 0 to 1 independently of severity.
- `LanguageAdapter` selects a grammar by path and returns one `ParsedFile` session per snapshot. Reuse the tree for all queries and release it in `finally`. The registry resolves each side independently, including extension changes. Go or Rust adapters can recognize tests in production files without rule changes. Only test extraction depends on `isTestFile()`. If syntax errors prevent comparison, warn and skip the affected pair.

### Applying the rules

| Rule | Proposed condition |
| --- | --- |
| SKIP_ADDED | A new or previously active test gains skip or todo. Report each new only once because it excludes other tests. |
| TEST_DELETED | An old test remains unmatched after D2. Copies retain their source. Warn and abstain when candidates are ambiguous. |
| ASSERTS_REMOVED | A matched test has old assertions left over after matching exact equivalents and recognized replacements. Count duplicates and avoid duplicating TEST_DELETED. |
| ASSERT_WEAKENED | A comparable pair loses a guarantee under D4. Attach both fragments and exclude the pair from the removal count. |
| SUPPRESSION_ADDED | Compare directives as a multiset by type, rule, and normalized target. A line shift alone adds no suppression. |
| EMPTY_CATCH | Compare empty handlers by context and occurrence. Report new or newly emptied handlers, including comment-only bodies and Python pass statements. |

New files start with empty lists on the old side. For copies, use the source as a baseline for internal changes without treating its tests as moves or deletions.

## Proposed contract for `src/git.ts`

The declarations below show the public API. Import domain types from `./types.js` with `import type`.

```ts
export interface GitWarning { path?: string; message: string }
export interface DiffResult {
  root: string
  files: readonly FileDiff[]
  warnings: readonly GitWarning[]
}
export declare function findRepoRoot(cwd: string): string
export declare function readDiff(cwd: string, mode?: DiffMode): DiffResult
```

`readDiff` defaults to `{ kind: 'working' }`. Fatal failures throw an `Error` with context and cause. Warnings identify gaps in coverage. The pseudocode below lists exact arguments for `execFileSync('git', args, { cwd: root, encoding: 'buffer', shell: false })`. The first call uses the supplied working directory. Set an explicit production buffer limit and report overflows.

### Resolving endpoints

```ts
['rev-parse', '--show-toplevel']
['rev-parse', '--verify', '--quiet', '--end-of-options', 'HEAD^{commit}']
['symbolic-ref', '--quiet', 'HEAD']
['show-ref', '--verify', '--quiet', headRef]
['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']
['merge-base', baseOid, headOid]
```

Strip only the final LF from the root path. Even from a subdirectory, analyze the entire repository using root-relative paths. Pin OIDs at the start. If HEAD fails to resolve, verify that it points to a local branch whose ref does not yet exist (`show-ref` exits with 1). Treat unreadable or broken HEADs as errors. Resolve the user ref only in base mode and use only verified OIDs afterward. Explain when a missing HEAD or lack of a common ancestor prevents base calculation. If several best ancestors exist, use the one Git returns.

| Mode | Before | After | Untracked files |
| --- | --- | --- | --- |
| working | HEAD or empty | current disk contents | include unless ignored |
| staged | HEAD or empty | index, stage 0 | exclude |
| base | merge-base(ref, HEAD) | current disk contents | include unless ignored |

Working and base modes show the net effect of staged and unstaged changes. If you stage a skip and revert it only on disk, staged mode detects it and working mode does not. Base mode also includes branch commits since divergence. `git diff <ref>` uses the ref tip directly and may differ if the other branch has advanced.

### Enumeration and metadata

```ts
// working with HEAD or base, where leftOid is headOid or mergeBaseOid
['diff', '--name-status', '-z', '-M', '-C', leftOid, '--']
// staged with HEAD
['diff', '--cached', '--name-status', '-z', '-M', '-C', headOid, '--']
// staged without HEAD
['diff', '--cached', '--name-status', '-z', '-M', '-C', '--']
// working without HEAD and index metadata in all modes
['ls-files', '--stage', '-z', '--']
// working and base
['ls-files', '--others', '--exclude-standard', '-z', '--']
// previous object modes by path
['--literal-pathspecs', 'ls-tree', '-z', leftOid, '--', path]
```

1. Split the buffer on NUL before decoding. Read status and path for A/M/D/T/U. For R/C, read the decimal suffix followed by source and destination fields. For example, `R087␀old.ts␀new.ts␀` gives 87. Validate fields and terminators. Preserve spaces, tabs, quotes, newlines, and Unicode without trimming or unescaping. Report and reject unknown statuses. Discard any rewrite score Git appends to M.
2. For `ls-files` and `ls-tree`, split the header from the path at the first tab. The index supplies mode, OID, and stage. The tree supplies mode, type, and OID. Group stages 1–3 or status U by path, warn once, and skip all records for that path. Without HEAD, working mode treats indexed paths still on disk as additions and includes untracked files. Staged mode without a revision already compares against an empty tree.
3. Add untracked files as A with `untracked: true`. Reconcile by path before reading contents. If an index deletion reappears on disk as an untracked file, compare it with the original as M or T. Git does not automatically match untracked destinations, and `-C` can miss copies from unchanged sources. D2 also matches deletions against additions.
4. Decode paths in Node using strict UTF-8 and preserve the BOM. For invalid bytes, skip the whole record and warn with the hexadecimal path. V1 does not support those names. Consume both R/C fields even when one is invalid to keep the reader aligned.

### Reading snapshots

```ts
// beforePath = oldPath for R/C, otherwise path
['show', headOid + ':' + beforePath, '--']
['show', mergeBaseOid + ':' + beforePath, '--']
['show', ':0:' + path, '--']
```

The first two forms correspond to `git show HEAD:path` and `git show <ref>:path` with the revision already resolved. The third reads the index. Pass each object specification as one argument. Supply standalone paths after `--` with `--literal-pathspecs`, including paths beginning with a dash or containing wildcards. Object arguments start with an OID or `:0:`. Never interpolate paths into a shell command.

- A has no before snapshot and D has no after snapshot. Set `exists: false` on that side without calling show. For R/C, read the destination on the after side. Ignore current disk contents in staged mode.
- In working and base modes, use `lstatSync` and `readFileSync` under the root. Check each component to avoid following links. Derive 100644/100755 from the executable bit for regular files. Check both modes before reading, especially for T. Warn and skip symlinks (120000), submodules (160000), directories, and special files. Repeat the analysis if a path unexpectedly disappears during a read.
- Check the buffer for NUL before decoding. Warn and skip the pair if either side is binary or invalid UTF-8. This heuristic can exclude UTF-16 and miss binary files without NUL. Raw disk contents may differ from blobs processed by Git filters.
- Distinguish ENOENT when launching Git ("Git was not found on PATH"), an invalid root ("The directory is outside a Git working tree"), an invalid ref ("The specified reference does not resolve to a commit"), and read failures with path and origin. Never interpret a failed show as a deletion.

## Decisions for Giorgio

### D1 · Grammar distribution

- **A.** Pin web-tree-sitter 0.25.10 and tree-sitter-wasms 0.1.13. One package covers several languages but requires a runtime downgrade and ties their updates together.
- **B (recommended).** Keep 0.27.3 and pin each official grammar separately. This allows independent updates and uses the verified types. Validate published assets and installation with optional native or build dependencies.

### D2 · Test identity

- **A.** Match logical paths and full names after applying renames. This is easy to explain, but changing a test name looks like a deletion.
- **B (recommended).** First match unique full names within each file pair, including case keys when available. Then match remaining tests within each language by normalized body fingerprints unique on both sides, excluding names and locations. This handles moves and renames with stable bodies. It requires a global pass and may miss simultaneous name and body changes. Exclude empty bodies, copies, and ambiguous matches from the second pass.

### D3 · Scope of local changes

- **A.** Compare index to disk in working mode, HEAD to index in staged mode, and ref tip to disk in base mode. Exclude untracked files. This follows Git shorthand, but the default mode misses staged changes and new tests.
- **B (recommended).** Use the endpoint table above. This covers the complete local result and isolates branch changes since the common ancestor. New files add cost and local work unrelated to the branch may appear. Staged mode keeps pre-commit checks focused.

### D4 · Assertion weakening

- **A.** Rank all matchers globally by strength. This is inexpensive but assumes questionable relationships between snapshots, exceptions, and equality.
- **B (recommended).** Compare structure and rank only known transitions. Require the same normalized subject, compatible polarity, and a strictly weaker guarantee. For example, a test may start accepting any exception from a function that previously had to throw a specific type. Switching from equality with zero to truthiness changes the meaning and falls outside this rule. This approach requires a table per framework and leaves some cases unclassified.

## Block 2 after approval

Apply D1 and verify a clean installation, grammar loading, and minimal parsing for JS, JSX, TS, TSX, and Python. Implement the types and Git layer. Use temporary repositories to test all three modes, missing HEAD, unusual paths, conflicts, renames, copies, and exclusions. Finish with type checking, a build, and tests. Full adapters and rules follow in later blocks.
