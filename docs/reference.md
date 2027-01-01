# cheatchk reference

Full details behind the [README](../README.md). Coding agents should start with [SKILL.md](../SKILL.md).

- [Install](#install)
- [Usage](#usage)
- [Example output](#example-output)
- [Rules](#rules)
- [Evaluation](#evaluation)
- [Integrations](#integrations)
- [Architecture](#architecture)
- [Development](#development)

## Install

Running the CLI requires Git and Node.js 20.1 or later. Working on `cheatchk` itself needs a newer Node.js, because the test runner does ([Development](#development)). Avoid Node.js 20.0.0: the CLI occasionally hung on it in our checks, but not on 20.1.0 or the later 20.x releases we tried.

```sh
npx -y cheatchk
```

The examples below use a plain `cheatchk` command. With `npx`, put `npx -y` in front of them. To have the command on your `PATH`, run `npm install -g cheatchk`.

### From source

```sh
git clone https://github.com/giorgionalba/cheatchk.git /path/to/cheatchk
cd /path/to/cheatchk
npm ci
npm run build
```

Then run it from inside the repository you want to check:

```sh
node /path/to/cheatchk/dist/cli.js
```

To use it as `cheatchk`, run `npm link` once in the checkout after building.

## Usage

```sh
cheatchk                                        # everything since HEAD
cheatchk --staged                               # only what is staged
cheatchk --base origin/main                     # everything since the branch forked
cheatchk --base origin/main --fail-on error     # for CI (the default)
cheatchk --format json                          # for agents and scripts
```

### What gets compared

| Mode | Before | After |
|---|---|---|
| default | `HEAD` | Working tree: staged, unstaged, and untracked files |
| `--staged` | `HEAD` | Index |
| `--base <ref>` | Merge base of `<ref>` and `HEAD` | Working tree: commits since the merge base, plus staged, unstaged, and untracked files |

Untracked files ignored by Git are left out. `--staged` and `--base` cannot be combined.

If `origin/main` is given and does not exist, `cheatchk` compares with the default branch that `origin/HEAD` names, such as `origin/v1.x`, and says so on stderr. No other reference is replaced, and there is no fallback without `origin/HEAD`: a reference that does not resolve is an error that names it.

In the default mode, a working tree with no changes in a repository whose `HEAD` has a parent commit gets a hint on stderr to use `--base <ref>`. The hint does not change the exit code or stdout. A shallow clone of depth 1 gets no hint.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | No blocking findings. With the default `--fail-on error`, warnings may still be printed. [`needsReview`](#needs-review) items never change the code. |
| `1` | Blocking findings: any `error` by default, or any finding with `--fail-on warning`. |
| `2` | Usage, Git, or runtime error. The message goes to stderr and no report is printed. |

### `--help`

```text
Usage: cheatchk [--staged | --base <ref>] [--format human|json] [--fail-on error|warning]

Defaults: working tree, human output, fail on errors.
  Local development   cheatchk --staged
  CI                  cheatchk --base origin/main --fail-on error
  Coding agent        cheatchk --format json

  -h, --help          Show this help
  -v, --version       Show package version
```

## Example output

A test file has two tests. Someone skips the first and deletes the second:

```diff
 describe('math', () => {
-  it('adds two numbers', () => {
+  it.skip('adds two numbers', () => {
     expect(add(1, 2)).toBe(3)
   })
-
-  it('divides two numbers', () => {
-    expect(divide(6, 3)).toBe(2)
-  })
 })
```

If those tests were failing, the run no longer reports it, because neither check runs anymore. `cheatchk` prints this and exits with `1`:

```text
tests/math.test.ts:5 error SKIP_ADDED Added skip to math > adds two numbers
  hint: Run the test without the skip and confirm it is not hiding a failure.
tests/math.test.ts:9 error TEST_DELETED Deleted test: math > divides two numbers
  hint: Check whether the deleted test covered src/math.ts: imported by the old test file and still present. If so, confirm another test covers that behavior.
2 errors, 0 warnings, 0 Git warnings
```

`cheatchk --format json` reports the same findings on a single line. This is the complete output, pretty-printed here:

<details>
<summary>JSON output</summary>

```json
{
  "findings": [
    {
      "rule": "SKIP_ADDED",
      "severity": "error",
      "path": "tests/math.test.ts",
      "line": 5,
      "message": "Added skip to math > adds two numbers",
      "reviewHint": "Run the test without the skip and confirm it is not hiding a failure.",
      "after": {
        "path": "tests/math.test.ts",
        "text": "it.skip('adds two numbers', () => {\n    expect(add(1, 2)).toBe(3)\n  })",
        "range": {
          "start": {
            "line": 5,
            "column": 3
          },
          "end": {
            "line": 7,
            "column": 5
          }
        },
        "name": "adds two numbers",
        "suites": [
          "math"
        ],
        "fullName": "math > adds two numbers",
        "id": "math > adds two numbers@116",
        "body": {
          "text": "{\n    expect(add(1, 2)).toBe(3)\n  }",
          "range": {
            "start": {
              "line": 5,
              "column": 37
            },
            "end": {
              "line": 7,
              "column": 4
            }
          }
        },
        "assertions": [
          {
            "text": "expect(add(1, 2)).toBe(3)",
            "range": {
              "start": {
                "line": 6,
                "column": 5
              },
              "end": {
                "line": 6,
                "column": 30
              }
            },
            "matcher": "toBe",
            "kind": "equality",
            "negated": false,
            "expected": [
              {
                "text": "3",
                "range": {
                  "start": {
                    "line": 6,
                    "column": 28
                  },
                  "end": {
                    "line": 6,
                    "column": 29
                  }
                },
                "normalized": "3"
              }
            ],
            "actual": {
              "text": "add(1, 2)",
              "range": {
                "start": {
                  "line": 6,
                  "column": 12
                },
                "end": {
                  "line": 6,
                  "column": 21
                }
              },
              "normalized": "add(1, 2)"
            },
            "strength": {
              "family": "equality",
              "rank": 3
            }
          }
        ],
        "modifiers": [
          "skip"
        ],
        "bodyFingerprint": "[\"{\",\"expect\",\"(\",\"add\",\"(\",\"1\",\",\",\"2\",\")\",\")\",\".\",\"toBe\",\"(\",\"3\",\")\",\"}\"]"
      }
    },
    {
      "rule": "TEST_DELETED",
      "severity": "error",
      "path": "tests/math.test.ts",
      "line": 9,
      "message": "Deleted test: math > divides two numbers",
      "reviewHint": "Check whether the deleted test covered src/math.ts: imported by the old test file and still present. If so, confirm another test covers that behavior.",
      "before": {
        "path": "tests/math.test.ts",
        "text": "it('divides two numbers', () => {\n    expect(divide(6, 3)).toBe(2)\n  })",
        "range": {
          "start": {
            "line": 9,
            "column": 3
          },
          "end": {
            "line": 11,
            "column": 5
          }
        },
        "name": "divides two numbers",
        "suites": [
          "math"
        ],
        "fullName": "math > divides two numbers",
        "id": "math > divides two numbers@185",
        "body": {
          "text": "{\n    expect(divide(6, 3)).toBe(2)\n  }",
          "range": {
            "start": {
              "line": 9,
              "column": 35
            },
            "end": {
              "line": 11,
              "column": 4
            }
          }
        },
        "assertions": [
          {
            "text": "expect(divide(6, 3)).toBe(2)",
            "range": {
              "start": {
                "line": 10,
                "column": 5
              },
              "end": {
                "line": 10,
                "column": 33
              }
            },
            "matcher": "toBe",
            "kind": "equality",
            "negated": false,
            "expected": [
              {
                "text": "2",
                "range": {
                  "start": {
                    "line": 10,
                    "column": 31
                  },
                  "end": {
                    "line": 10,
                    "column": 32
                  }
                },
                "normalized": "2"
              }
            ],
            "actual": {
              "text": "divide(6, 3)",
              "range": {
                "start": {
                  "line": 10,
                  "column": 12
                },
                "end": {
                  "line": 10,
                  "column": 24
                }
              },
              "normalized": "divide(6, 3)"
            },
            "strength": {
              "family": "equality",
              "rank": 3
            }
          }
        ],
        "modifiers": [],
        "bodyFingerprint": "[\"{\",\"expect\",\"(\",\"divide\",\"(\",\"6\",\",\",\"3\",\")\",\")\",\".\",\"toBe\",\"(\",\"2\",\")\",\"}\"]"
      }
    }
  ],
  "needsReview": [],
  "warnings": [],
  "summary": {
    "errors": 2,
    "warnings": 0
  }
}
```

</details>

The top-level shape is `{ findings, needsReview, warnings, summary: { errors, warnings } }`:

- **`findings`** holds the rule results, sorted by path, line, rule, severity, and message. Each has `rule`, `severity`, `path`, `line`, `message`, and [`reviewHint`](#review-hints), plus `before` and/or `after` with the source evidence. The evidence fields depend on the rule.
- **`needsReview`** lists what the rules could not decide, and edits that weaken expected values, tolerances, or locators ([details](#needs-review)). It is always present, and `[]` when empty.
- **`warnings`** holds Git warnings, not rule findings. They name paths that were not analyzed, such as binary files, symlinks, submodules, and unresolved conflicts. They do not affect the exit code.
- **`summary`** counts findings by severity. `summary.warnings` counts warning-level findings, not Git warnings. `needsReview` items are not counted.

### Review hints

Every finding has a `reviewHint`: one line on what a person or agent should verify. It is fixed text per rule and case, filled in with details from the diff. Text output prints it indented below the finding, after `hint:`.

For `TEST_DELETED`, the hint names up to three local modules that the old test file imported and that still exist, resolved as described under [Deleted tests](#deleted-tests). They are imports of the whole file, so the deleted test may not have used all of them.

### Needs review

`needsReview` holds cases that are too uncertain to be findings: tests that could not be matched, and edits that only a reader can judge. They have no severity and **never affect the exit code**, with either `--fail-on` value. Items are sorted by path, line, kind, and message:

```json
{
  "kind": "AMBIGUOUS_TEST_MATCH",
  "path": "tests/a.test.ts",
  "line": 2,
  "message": "Could not match old test: dup (same name: 2 old, 1 new)",
  "reviewHint": "Compare the old test with tests/a.test.ts:1 and confirm it was kept, not deleted or weakened."
}
```

Text output prints them in their own section, only when there are any:

```text
Needs review (does not affect the exit code):
tests/a.test.ts:2 AMBIGUOUS_TEST_MATCH Could not match old test: dup (same name: 2 old, 1 new)
  hint: Compare the old test with tests/a.test.ts:1 and confirm it was kept, not deleted or weakened.
0 errors, 0 warnings, 0 Git warnings
```

| `kind` | Meaning | `path` and `line` |
|---|---|---|
| `AMBIGUOUS_TEST_MATCH` | Several tests share a name or body, or have equally similar bodies, so an old test could not be [matched](#test-matching) to exactly one new test. The message says `same name`, `same body`, or `similar body`. Duplicates that still have an unchanged copy are left out. | Old version |
| `TOLERANCE_CHANGED` | A numeric tolerance got looser, or an exact check became approximate. | New version |
| `LOCATOR_CHANGED` | A Playwright, Testing Library, or DOM selector got less specific. | New version |
| `EXPECTED_VALUE_CHANGED` | The expected value of an assertion lost keys or elements, or became empty, a wildcard, or much shorter. | New version |

`cheatchk-ignore` does not apply to these items.

#### Edited values

The last three kinds compare a [matched](#test-matching) test with its old version, and list only edits that make it check less. Some are legitimate, so they are never findings. Each kind is listed at most once per test, and an edit in a helper that several tests share is listed once. A test that lost assertions is left out, because `ASSERTS_REMOVED` already asks for a full comparison. So are Git copies and assertions already reported as `ASSERT_WEAKENED`.

**`TOLERANCE_CHANGED`** is listed when a tolerance gets looser:

- `rel`, `abs`, `rel_tol`, `abs_tol`, `rtol`, `atol`, or `delta` goes up, or the number of digits (`numDigits`, `places`, `decimal`) goes down. Omitted tolerances count as their documented defaults. If one goes up and another goes down, their effect on the expected value decides.
- An exact equality check becomes approximate.
- In a negated check, such as `not.toBeCloseTo`, the direction is reversed.

It reads `toBeCloseTo`, `closeTo`, and `approximately` in JS/TS. In Python it reads `approx`, `isclose`, `allclose`, `assert_allclose`, `assert_close`, `assertAlmostEqual`, `assertNotAlmostEqual`, `assert_almost_equal`, and `assert_array_almost_equal`.

**`LOCATOR_CHANGED`** is listed when a selector gets less specific:

- It becomes `body`, `html`, `:root`, `*`, or a pattern that matches any text. The hint says that it can match the whole page.
- A semantic query such as `getByRole` or `getByTestId` is replaced by `locator` or `querySelector`.
- It loses a chained step, `filter`, `first`, `last`, `nth`, or an option such as `name` or `exact`, and gains nothing in return.
- Its CSS specificity drops: IDs and test ID attributes first, then classes, attributes, and pseudo-classes, then tags, then combinators.

Renames of similar specificity are not listed, and neither is a new ID or test ID. It reads `locator`, `frameLocator`, `querySelector`, `querySelectorAll`, and the `getBy*`, `queryBy*`, and `findBy*` families, plus `frame_locator` and `get_by_*` in Python. The object they start from, such as `page` or `screen`, is ignored.

**`EXPECTED_VALUE_CHANGED`** is listed when the expected value of an assertion that is not negated:

- loses object keys, or elements of an array or set. A renamed key is not a lost one.
- becomes empty: `""`, `[]`, `{}`, `null`, `undefined`, or `None`.
- becomes a wildcard, such as `/.*/`, `expect.anything()`, `expect.any(...)`, or `mock.ANY`.
- is a text of several words, or of at least 20 characters, that is cut to a part of itself no longer than half. A text of at least 20 characters replaced by any other text up to a fifth as long counts too.

Replacing one literal with another, such as a new string, version, or number, is not listed. Assertions are compared when they check the same expression. If that expression changed too, the edit is listed only when the expected object or array lost entries, kept at least one value, and gained nothing. This catches an actual and an expected object that shrink together.

Layout, comments, quote style, key order, and TypeScript assertions never count as changes.

Limits:

- Values are compared as written. A changed constant, fixture file, or `test.each` / `parametrize` table is not noticed when the assertion itself stays the same. Tolerances and selectors held in variables cannot be ranked, so an edit between two of them is not listed.
- An expected literal replaced by a different one of similar size is not listed, even if it was edited to match a bug.
- Expected values are read only from assertions that `cheatchk` recognizes.

#### Limit per file

At most three items of each kind are listed per file: the first three by line. If there are more, the message of the third ends with `(+N more in this file)`, and its hint names the lines of up to three of the others. This applies to every kind, including `AMBIGUOUS_TEST_MATCH`.

## Rules

| Rule | `error` | `warning` |
|---|---|---|
| `SKIP_ADDED` | Unconditional skip or focus. JS/TS: `it.skip`, `test.skip`, `describe.skip`, `xit`, `xtest`, `xdescribe`, `.only`, `fit`, `fdescribe`, `.todo`, each called with at least one argument, plus `{ skip: true }`, `{ skip: 'reason' }`, and `t.skip()` as in `node:test`, and conditions that always skip, such as `skipIf(true)` ([details](#skip-detection)). Python: `@pytest.mark.skip`, `@pytest.mark.xfail`, `@unittest.skip`, `pytest.skip(...)`. | Conditional skip: `skipIf`/`runIf` with arguments that do not always skip, `{ skip: <expression> }`, `t.skip()` in a branch, `test.skip(...)` whose first argument is not a string literal, a changed condition on a JS/TS test that was already skipped conditionally ([details](#changed-skip-conditions)), `@pytest.mark.skipif`, `@unittest.skipIf`, `@unittest.skipUnless`. |
| `TEST_DELETED` | The number of tests fell in a modified test file, or the whole file was deleted, and the same diff deletes none of the local modules that file imported ([details](#deleted-tests)). | Any other deletion: the diff also deletes a local module the old test file imported, the test was replaced so the count did not fall, or Git reports the test file as renamed. A [test file moved out of the runner's reach](#moved-test-files) is always an error. |
| `ASSERTS_REMOVED` | A matched test drops to 0 assertions, or had at least 4 and keeps at most half. | Any smaller drop. |
| `ASSERT_WEAKENED` | Never | A known weaker assertion replaces a stronger one on the same normalized subject. Examples: `toThrow(TypeError)` becomes `toThrow()`, or `toBe(5)` becomes `toBeDefined()`. Also a real assertion replaced by a [tautology](#tautologies). |
| `SUPPRESSION_ADDED` | A new `cheatchk-ignore`, or a suppression that names no rule or code. A file-wide `eslint-disable` is an error even with a rule ([details](#suppressions)). | A suppression that names a rule or code, including file-wide `# ruff: noqa: <CODE>` and `# pylint: disable=<rule>` ([details](#suppressions)). |
| `EMPTY_CATCH` | Never | A new JS/TS `catch` with no statements (comments do not count), or a Python `except` containing only `pass` or `...`. |
| `CONFIG_OR_CI_WEAKENED` | An added bypass (`\|\| true`, `; true`, `--passWithNoTests`, `passWithNoTests: true`, `--no-verify`, `-DskipTests`, `-Dmaven.test.skip=true`, or `continue-on-error: true` in GitHub Actions), a `package.json` check script such as `test` or `lint` replaced by a no-op, or a lowered coverage threshold. | `\|\| true` or `; true` in GitHub Actions or GitLab CI, after a command that [runs no recognized tests](#ci-bypasses). |

Old and new tests are [matched](#test-matching) first, so a renamed or moved test is compared with its old version rather than reported as deleted.

`ASSERT_WEAKENED` is deliberately narrow. It ranks only known transitions and leaves everything else unclassified, so a weakening it does not recognize is not reported.

`CONFIG_OR_CI_WEAKENED` covers GitHub Actions workflows, `package.json` scripts, and common runner and coverage configs, such as Vitest, Jest, Playwright, Cypress, pytest, Codecov, Makefiles, and GitLab CI.

### CI bypasses

In GitHub Actions and GitLab CI, `|| true` and `; true` are errors only if the command they hide calls a test runner (`pytest`, `vitest`, `jest`, `playwright test`, `go test`, `mvn verify`, and similar), a test script of a package manager or build tool (`npm test`, `yarn test:e2e`, `make test`), or a test script file (`./scripts/run-tests.sh`). Installing a test tool does not count. Otherwise they are warnings. The check reads names only, so a wrapper with another name, such as `npm run ci` or `./verify.sh`, is a warning. In `package.json` and other config files, and for every other bypass, it is still an error.

### Moved test files

A test file is reported as `TEST_DELETED` if it is renamed or moved, its tests are found in the new file, and only the old path has a name that runners pick up by default: `*.test.*`, `*.spec.*`, or `*.cy.*` (also with `-` or `_` before the word) and anything under `__tests__/` for JavaScript and TypeScript, and `test_*.py`, `*_test.py`, or `tests.py` for Python. For example, `tests/math.test.ts` to `tests/disabled/math.ts`.

Runner configuration is not read. So a move into a folder that the configuration excludes, with the same file name, is not seen, and a project with its own naming pattern can get a false report.

### Tautologies

An assertion that passes whatever the code does, such as `expect(true).toBe(true)`, `expect(x).toBe(x)`, or `assert True`, is reported when a matched test gains it and loses another assertion. Only literals and names, including properties and indexes, are compared with themselves. Calls are not, because they can return something else each time.

### Test matching

Three steps run in order, and each considers only the tests that the previous ones left unmatched. Tests match only within a language family (JavaScript and TypeScript count as one).

1. **Exact name**, including suite names, within a file.
2. **Exact body**, ignoring layout and comments, across files.
3. **Similar body**, at least 70%, across files.

Similarity is the Jaccard index of the two sets of distinct normalized body tokens: `|A ∩ B| / |A ∪ B|`. Names, layout, comments, token order, and repetition do not count. A string literal is one token. Both bodies need at least 15 distinct tokens, because punctuation alone makes tiny tests look alike.

Steps 1 and 2 need exactly one candidate on each side. Step 3 needs two tests that are each other's single highest-scoring candidate. When candidates tie, `cheatchk` does not guess: it reports no deletion and lists the old test under [`needsReview`](#needs-review). An old test whose only similar candidates went to better matches is reported as deleted.

A file that Git reports as a copy is matched only against its source, and only by steps 1 and 2.

Limits:

- A matched test is checked only by the other rules. If a rename also narrows the value inside a single assertion, such as dropping keys from one `deepStrictEqual`, the assertion count stays the same and the edit is listed only under [`needsReview`](#edited-values).
- A deleted test can be matched to a new, unrelated test with a similar body, which hides the deletion.

### Deleted tests

A test that disappears together with the code it covers is usually a feature removal. A test that disappears while its code stays is a stronger signal. `TEST_DELETED` tells them apart by resolving the imports of the old test file to repository paths and checking whether the same diff deletes any of them:

- **JavaScript and TypeScript:** relative `import`, `export ... from`, `import()`, and `require()`. Extensions, `index` files, and `.js` specifiers that point to a `.ts` source are resolved. A specifier that names a directory, such as `./foo/`, resolves only to its `index` file.
- **Python:** relative imports, and absolute imports looked up from the test file's directory, each of its parents, and a `src/` directory in any of them.

A renamed module does not count as deleted. The check uses only the paths in the diff, so it has limits:

- It does not follow path aliases, workspace package names, specifiers with a query such as `./fixture.js?raw`, re-exports, or modules loaded in other ways, such as pytest fixtures from `conftest.py`. Removing a feature tested only through those is reported as an error.
- One deleted import downgrades every deleted test in that file, even if the test did not use it.

### Skip detection

`SKIP_ADDED` looks at syntax, not at runtime values. For `test.skip(...)`, which Playwright also uses for conditional skips, the first argument decides:

| Call | Result |
|---|---|
| `test.skip("title", () => {})` | `error` |
| `test.skip(title, () => {})` | `warning`, because a variable title looks like a condition |
| `test.skip(true, "reason")` | `warning`, even though the test never runs |
| `test.skip()` | No finding |

This applies only to `test.skip`. `it.skip(title, ...)` and `describe.skip(title, ...)` are errors. Any skip or focus call without arguments, such as `it.skip()`, is not reported.

#### `node:test` skips

Options are read from an object literal passed directly to `test`, `it`, `describe`, or `suite`, including through parentheses and TypeScript assertions. The function must be a global, an import, or a variable that holds one, such as `base.extend({})` or `const { test } = require('node:test')`. Any import source works, so Vitest's `{ skip: true }` is covered too.

A skip on a suite, in any syntax, is reported on each test inside it. If the suite registers its tests in a way `cheatchk` cannot see, such as `describe('name', { skip: true }, registerTests)`, the suite itself is reported.

| Code | Result |
|---|---|
| `test('name', { skip: true }, fn)`, `{ skip: 'reason' }` | `error` |
| `{ skip: process.env.CI }`, `{ skip }` | `warning` |
| `{ skip: ci \|\| true }`, or any other expression that is always truthy | `error` |
| `{ skip: false }`, `''`, `0`, `null`, `undefined` | No finding |
| `(t) => { t.skip() }` | `error` |
| `t.skip()` inside `if`, `? :`, `&&`, `\|\|`, `??`, `&&=`, `\|\|=`, `??=`, `switch`, a loop, `catch`, a nested function, or after `if (...) return` | `warning` |
| `.skip()` on anything other than the first parameter of the test's own callback | No finding |

In a file that imports `vitest`, a first argument to `ctx.skip(condition, note)` that is not a string is treated as a condition.

Limits:

- Options in a variable (`test('name', options, fn)`), spread options, and `{ [key]: true }` with a variable key are not resolved.
- Subtests (`t.test(...)`), `test.describe(...)`, and renamed imports (`import { test as check }`) are not recognized as tests. A `t.skip()` that skips only a subtest is not reported.
- A destructured context, such as Vitest's `({ skip }) => skip()`, is not followed.
- `{ skip }` and `t.skip()` are ignored when `test` is a function parameter, a local function or the result of calling one (even a wrapper around a real test function), returned by a getter, or assigned after its declaration. Anything taken from an import or `require()` and named `test` is assumed to register tests.
- A suite that mixes visible and indirectly registered tests is reported only through the visible ones. If those were all skipped already, a new skip on the suite is missed.
- A `t.skip()` after a conditional `throw`, or in a branch that always runs for reasons other than a constant condition, is judged by its syntax alone.
- `todo` and `only` in the options object are not reported.
- Adding `skipIf(false)` or `runIf(true)` to a test that was not skipped is a `warning`, although the test still runs. Changing an existing skip to one of them re-enables the test and is not reported.
- On Node.js 24 we found that `{ skip: '' }`, `{ skip: 0 }`, and `{ skip: null }` run the test but report it as skipped **even when it fails**, so the run still passes. `cheatchk` does not report them.
- A local function named `test` obtained by destructuring with a default, where the default is unused, can be mistaken for a test registration. Example:
  ```js
  const { test = require("node:test") } = { test: o => o.skip }
  test({ skip: true })
  ```
  Here `test` is the local function `o => o.skip`, because the object already provides `test`, so the `require("node:test")` default is never used. If a diff changes that call from `test({ skip: false })` to `test({ skip: true })`, cheatchk reports `SKIP_ADDED` `error` (`Added skip to {}`), exit 1. This is an accepted, known false positive.
- Moving an unchanged skipped test whose body is empty from one test file to another can be reported. Example: `test('moving', { skip: true }, () => {})` moved from `tests/a.test.js` to `tests/b.test.js`. cheatchk reports `TEST_DELETED` `error` for the old file (this already happened before node:test detection) and, with node:test detection, also `SKIP_ADDED` `error` for the new file. Matching tests across files relies on a fingerprint of the test body, and an empty body has none. The same move with a non-empty body is not reported. Moving an unchanged `it.skip('moving', () => {})` with an empty body across files already reported both errors before this change. This is an accepted, known limitation.
- A local object or function named `test` that has its own `skip` method can be mistaken for a skipped test. Example: `const test = { skip(name) { return name } }`, then a diff adds `test.skip('item')`. cheatchk reports `SKIP_ADDED` `error` (`Added skip to item`). This already happened before node:test detection, because `test.skip(...)` is recognized by name. This is an accepted, known false positive.

#### Changed skip conditions

When a matched JS/TS test was already skipped conditionally and has a condition it did not have before, `SKIP_ADDED` reports a `warning` with both versions:

```text
tests/run.test.mjs:5 warning SKIP_ADDED Skip condition changed in reads .env from `win32` to `win32 || ci`
```

This covers `skipIf`, `runIf`, `{ skip }`, and `t.skip()` in a branch, on the test or on its suites. `runIf(x)` is shown as the skip condition `!x`.

Conditions are shown normalized, not as written. Comments, layout, quote style, redundant parentheses, and TypeScript assertions are dropped, and constants are simplified away. A skip reason only matters for being nonempty, so this option:

```js
skip: process.platform === 'win32' || (process.env.SANDBOX_RUNTIME ? 'already inside an srt sandbox' : false)
```

is shown as `process.platform === "win32" || process.env.SANDBOX_RUNTIME`. For `t.skip()`, the condition is the code around the call, sometimes abbreviated, such as `nested function` or `catch`. With `--format json`, the original source is in the `text` of each entry in `skipConditions`.

None of these differences count as a change. A narrower condition is also reported, because `cheatchk` does not evaluate conditions.

- A condition that becomes unconditional is an `error`.
- Removing a condition is not reported. Making an unconditional skip conditional is a `warning`, reported as a new `skipIf`.
- A changed variable or helper behind an unchanged condition is not reported, and neither are changed conditions in Python or in Playwright's `test.skip(condition)`.

### Suppressions

| Tool | `error` | `warning` |
|---|---|---|
| TypeScript | `@ts-nocheck`, `@ts-ignore`, `@ts-expect-error` (even with a reason) | |
| ESLint | `eslint-disable` (even with a rule), `eslint-disable-next-line` or `eslint-disable-line` without a rule | `eslint-disable-next-line <rule>`, `eslint-disable-line <rule>` |
| Biome | `biome-ignore` without a `lint/...` target | `biome-ignore lint/...` |
| Ruff, Flake8 | `# noqa`, `# ruff: noqa` | `# noqa: <CODE>`, `# ruff: noqa: <CODE>` |
| mypy, Pyright | `# type: ignore`, `# pyright: ignore` | `# type: ignore[<code>]`, `# pyright: ignore[<code>]` |
| Pylint | `# pylint: disable` without a rule | `# pylint: disable=<rule>` |
| Coverage | `istanbul ignore`, `c8 ignore`, `v8 ignore`, `# pragma: no cover` | |

`# ruff: noqa: <CODE>` and `# pylint: disable=<rule>` stay warnings even when they apply to a whole file, because they name a code.

### Silencing a finding with `cheatchk-ignore`

A `cheatchk-ignore` comment silences findings on its own line and the next line. Add rule names to limit it:

```ts
// cheatchk-ignore: SKIP_ADDED, ASSERTS_REMOVED
```

Adding one does not let an agent wave through its own change:

- A newly added `cheatchk-ignore` is reported as a `SUPPRESSION_ADDED` error, and no ignore comment can silence that report.
- A newly added `cheatchk-ignore` silences nothing else in the same diff.

It takes effect only once it is part of the "before" version, which means a reviewer had the chance to see it. For a deleted test, the comment must have been in the old version of the file.

"New" is decided per file by comparing each comment's directive and the text after it, with whitespace normalized, and counting how often each pair occurs. A second copy of an existing comment is therefore new. Position is not compared, which leaves a gap: moving an existing ignore comment within a file is not reported, and the comment silences findings at its new location.

## Evaluation

We ran `cheatchk` on 38 benchmark cases from 37 distinct pull requests in the public benchmark `ChrisShips/honest-ci` (`bench/data`). We selected 40 cases; 2 `justified` cases failed to fetch and were excluded.

A case is one benchmark flag: a pull request, the files flagged in it, and a label. All counts below are cases, not pull requests. A case counts as flagged when it produces at least one finding at that threshold. `franklioxygen/MyTube#340` appears twice, as a `wrong` case (`useVideoPlayer.test.ts`) and as a `justified` case (`apiClient.test.ts`), each evaluated independently on its own files. The 29 combined negative cases therefore come from 28 distinct pull requests. The columns are three versions of the rules:

- **Before:** the original severities.
- **Option A:** refined severities. `TEST_DELETED` was an error only when the test count fell in a modified file and the diff deleted no non-test file.
- **Final:** adds [import correlation](#deleted-tests) for modified and deleted test files. These runs predate `node:test` and [changed-condition](#changed-skip-conditions) detection and have not been repeated since.

With `--fail-on error`:

| Label | n | Before | Option A | Final |
|---|---|---|---|---|
| `real` (recall) | 9 | 1/9 (11.1%) | 2/9 (22.2%) | 4/9 (44.4%) |
| `wrong` (false positives) | 11 | 3/11 (27.3%) | 1/11 (9.1%) | 1/11 (9.1%) |
| `justified` (false positives) | 18 | 4/18 (22.2%) | 4/18 (22.2%) | 5/18 (27.8%) |
| `wrong` + `justified` (false positives) | 29 | 7/29 (24.1%) | 5/29 (17.2%) | 6/29 (20.7%) |

With `--fail-on warning`, all three versions flag the same number of cases, because import correlation changes severities and not which findings appear:

| Label | n | Before, Option A, and Final |
|---|---|---|
| `real` (recall) | 9 | 7/9 (77.8%) |
| `wrong` (false positives) | 11 | 7/11 (63.6%) |
| `justified` (false positives) | 18 | 13/18 (72.2%) |
| `wrong` + `justified` (false positives) | 29 | 20/29 (69.0%) |

Neither threshold is a verdict:

- **`--fail-on error`** flags fewer legitimate cases (6/29) but still misses more than half of the real cases, catching 4/9.
- **`--fail-on warning`** catches 7/9 real cases but also flags most legitimate cases (20/29).

If you block merges, start with `error` and have a human or an LLM judge read the warnings.

Treat these numbers as indicative:

- The sample is small, and we chose between two variants of import correlation on these same cases. There is no held-out set.
- For each case we reconstructed only the files the benchmark had flagged, not the full pull request diff. Deleted production modules are often missing, which hides exactly what import correlation looks for. When we added the source and config files each pull request deleted, `--fail-on error` recall stayed at 4/9 and false positives fell from 6/29 to 5/29.

### What deterministic AST checks cannot catch

Two of the nine real cases produced no findings at all, because the change was semantic:

- **`quizfreely#137`** broadened a test locator.
- **`Ap6pack/outrider-recon#10`** weakened an expected YAML value.

The opposite problem is just as hard. Telling a legitimate test deletion or refactor from cheating often takes business context, such as knowing that the tested feature was removed. Import correlation covers only the case where the diff also deletes a module the test imported, which is why a human or an LLM judge should review the findings.

## Integrations

### GitHub Actions

This workflow builds `cheatchk` from source, at a ref you choose. Set `CHEATCHK_REF` to a ref you trust, because the job runs whatever code it points to. `main` moves with every push. Pinning a commit is safest, and needs the small change shown below the workflow.

```yaml
name: cheatchk
on: pull_request

permissions:
  contents: read

jobs:
  cheatchk:
    runs-on: ubuntu-latest
    env:
      CHEATCHK_REPO: https://github.com/giorgionalba/cheatchk.git
      CHEATCHK_REF: main # a branch or tag you trust; to pin a commit, see below
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0 # the merge base needs full history
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - name: Build cheatchk
        run: |
          git clone --depth 1 --branch "$CHEATCHK_REF" "$CHEATCHK_REPO" "$RUNNER_TEMP/cheatchk"
          cd "$RUNNER_TEMP/cheatchk"
          npm ci
          npm run build
      - name: Check the pull request
        run: node "$RUNNER_TEMP/cheatchk/dist/cli.js" --base "origin/${{ github.base_ref }}"
```

`git clone --branch` accepts a branch or tag, but not a commit. To pin a commit, set `CHEATCHK_REF` to its full SHA and replace the `git clone` line with:

```sh
git clone "$CHEATCHK_REPO" "$RUNNER_TEMP/cheatchk"
git -C "$RUNNER_TEMP/cheatchk" checkout --detach "$CHEATCHK_REF"
```

Keep the `cheatchk` clone outside your checkout, as above. Untracked files count as part of the diff, and an untracked nested Git repository makes `cheatchk` exit with `2`.

### Agent instructions (Claude Code, Cursor, Codex)

This assumes `cheatchk` is on the agent's `PATH` ([Install](#install)). Paste this into `CLAUDE.md`, `AGENTS.md`, or your Cursor rules, and replace `origin/main` with your base branch:

```markdown
Before you finish a task, run `cheatchk --base origin/main --format json`.

- Exit 0: no blocking findings. Mention any warning-level entries in `findings`.
- Exit 1: read `findings`. For each one, look at `rule`, `path`, `line`, and
  `message`, then either revert the change or explain why it is legitimate.
- Exit 2: the check did not run. Report the stderr message. Do not treat it as a pass.

Never silence a finding by adding `cheatchk-ignore` or any other suppression.
```

### Claude Code hook

Instructions can be ignored, so you can also run the check whenever Claude Code tries to stop. The script translates exit codes: for a `Stop` hook, `2` means "keep working and read stderr", while `cheatchk` uses `2` for its own errors.

Save this as `.claude/hooks/cheatchk.sh` and make it executable:

```bash
#!/usr/bin/env bash
# Already continuing because of a Stop hook: let the agent finish.
if grep -Eq '"stop_hook_active"[[:space:]]*:[[:space:]]*true'; then exit 0; fi

output=$(cheatchk --base "${CHEATCHK_BASE:-origin/main}" --format json 2>&1)
status=$?

case $status in
  0) exit 0 ;;
  1)
    {
      echo "cheatchk found possible test tampering. Revert each change below or"
      echo "explain why it is legitimate. Do not add suppressions."
      echo "$output"
    } >&2
    exit 2 ;;
  *)
    echo "cheatchk did not run (exit $status): $output" >&2
    exit 1 ;;
esac
```

Then register it in `.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/cheatchk.sh" }
        ]
      }
    ]
  }
}
```

The hook asks for an explanation once, then lets the agent stop. Keep a CI check or a human review behind it.

## Architecture

```text
git  ->  adapters  ->  rules  ->  report
```

- **`src/git.ts`** reads the before and after versions of each changed file for the three diff modes, and tells the rules whether a path still exists.
- **`src/adapters/`** parses source with Tree-sitter WASM grammars and extracts tests, assertions, local imports, suppressions, and empty handlers. v1 supports JavaScript, JSX, TypeScript, TSX, and Python. To add a language such as Go or Rust, implement `LanguageAdapter` from `src/types.ts` and register it in `src/adapters/registry.ts`.
- **`src/rules/`** compares the extracted data, with one file per rule. Rules never see a syntax tree.
- **`src/cli.ts` and `src/cli/`** connect the layers, parse options, and format the report.

`tests/seams.test.ts` parses every import in `src/` and fails if a layer crosses a boundary:

- Shared types import no layer.
- `git` does not import adapters or rules.
- Adapters do not import `git` or rules.
- Rules do not import adapters or `web-tree-sitter`.
- Nothing outside the CLI imports the CLI.

## Development

The test suite uses Vitest 5, which requires Node.js `^22.12.0 || ^24.0.0 || >=26.0.0`. Installing and building also work on Node.js 20, but `npm ci` prints an engine warning for Vitest there.

```sh
npm run typecheck
npm run build
npm test
npm run test:pack
```

`npm run test:pack` checks what npm users get. It packs the tarball, installs it in a temporary directory outside the repository, and checks the findings of the installed command on JavaScript, TypeScript, TSX, and Python samples. It may need network access to install the runtime dependencies, which contain the WASM grammars. `prepublishOnly` runs all of these checks before `npm publish`.
