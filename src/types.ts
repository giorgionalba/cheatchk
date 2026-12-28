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

/** One-based UTF-16 columns and lines. Range ends are exclusive. */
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

export type Modifier = 'skip' | 'skipIf' | 'only' | 'todo'
export interface TestBlock extends Fragment {
  id: string
  name: string
  suites: readonly string[]
  fullName: string
  body: Fragment | null
  /** JSON array of the normalized tokens of a nonempty body, independent of name and location. */
  bodyFingerprint?: string
  assertions: readonly Assertion[]
  modifiers: readonly Modifier[]
  /**
   * When the test is skipped, for each conditional skip on it or its suites.
   * `normalized` ignores layout and is comparable across versions of a file.
   * It is `false` for a `skipIf` or `runIf` call that never skips.
   */
  skipConditions?: readonly Expression[]
  parameters?: { source: Fragment; caseKey?: string }
}

/** A literal in an expected value, or anything else that cannot be taken apart. */
export interface ExpectedValue {
  /** Keys and indexes that lead to it. Empty when the expected value is not an object or array. */
  path: readonly string[]
  /** Ignores layout, quote style, and tolerances. */
  value: string
  /** It is compared with a tolerance. */
  approximate: boolean
}
export interface Expectation extends Fragment {
  /** The checked expression, comparable across versions of a file. */
  subject: string
  negated: boolean
  /** It is an equality check, which is exact unless a value is `approximate`. */
  equality: boolean
  expectedText: string
  values: readonly ExpectedValue[]
}
/** A call that accepts a numeric tolerance, such as `approx(x, rel=0.1)`. */
export interface ToleranceCall extends Fragment {
  name: string
  /** The call without its tolerances, comparable across versions of a file. */
  key: string
  /** It belongs to a negated assertion. */
  negated: boolean
  /** The positional arguments that are not tolerances. */
  compared: readonly string[]
  tolerances: readonly { name: string; value: string }[]
}
/** One call in a locator chain. `options` holds the entries of object arguments, or keyword arguments. */
export interface LocatorStep {
  name: string
  args: readonly string[]
  options: readonly { name: string; value: string }[]
}
/** A chain of selector calls, such as `getByRole('dialog').getByText('OK')`, without its root. */
export interface Locator extends Fragment {
  key: string
  steps: readonly LocatorStep[]
}
/** What a test compares and selects, for noticing edits that keep the number of assertions. */
export interface TestChecks {
  expectations: readonly Expectation[]
  tolerances: readonly ToleranceCall[]
  locators: readonly Locator[]
}

/** A suite, in the shape of a test so that both can be matched and reported alike. */
export interface SuiteBlock extends TestBlock {
  /** It registers something, but no test or nested suite inside it is visible. */
  opaque: boolean
}

export type RuleId =
  | 'SKIP_ADDED' | 'TEST_DELETED' | 'ASSERTS_REMOVED'
  | 'ASSERT_WEAKENED' | 'SUPPRESSION_ADDED' | 'EMPTY_CATCH'
  | 'CONFIG_OR_CI_WEAKENED'
export type Severity = 'error' | 'warning'
export interface Evidence extends Fragment { path: string }
export type Finding = {
  rule: RuleId
  severity: Severity
  path: string
  line: number
  message: string
  /** One line on what a person or agent should verify. */
  reviewHint: string
  confidence?: number
} & (
  | { before: Evidence; after?: Evidence }
  | { before?: Evidence; after: Evidence }
)

/** Something the rules could not decide, or an edit that only a reader can judge. It is not a finding and never affects the exit code. */
export interface NeedsReviewItem {
  kind: 'AMBIGUOUS_TEST_MATCH' | 'TOLERANCE_CHANGED' | 'LOCATOR_CHANGED' | 'EXPECTED_VALUE_CHANGED'
  path: string
  line: number
  message: string
  reviewHint: string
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
/** An import that may refer to a file in the repository, not yet resolved to a path. */
export type LocalImport =
  | { language: 'javascript'; specifier: string }
  /** `level` counts leading dots. `names` lists what a `from` import binds. */
  | { language: 'python'; level: number; module: readonly string[]; names: readonly string[] }
export interface ParsedFile {
  isTestFile(): boolean
  extractTests(): readonly TestBlock[]
  extractSuites(): readonly SuiteBlock[]
  extractAssertions(scope: SourceRange): readonly Assertion[]
  extractChecks(test: TestBlock): TestChecks
  suppressions(): readonly Suppression[]
  emptyCatches(): readonly Fragment[]
  localImports(): readonly LocalImport[]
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
