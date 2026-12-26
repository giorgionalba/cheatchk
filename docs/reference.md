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

Running the CLI requires Git and Node.js 20.1 or later. Working on `cheatchk` itself needs a newer Node.js, because the test runner does ([Development](#development)). Avoid Node.js 20.0.0: the CLI occasionally hung on it in our checks, but not on 20.1.0 or the later 20.x releases we tried. `cheatchk` is not published to npm yet, so build it from source. The GitHub repository is private, so cloning requires access:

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

To get a `cheatchk` command on your `PATH`, run `npm link` once in the checkout after building. The examples below assume you did.

## Usage

```sh
cheatchk                                        # everything since HEAD
cheatchk --staged                               # only what is staged
cheatchk --base origin/main                     # everything since the branch forked
cheatchk --base origin/main --fail-on warning   # stricter
cheatchk --format json                          # for agents and scripts
```

### What gets compared

| Mode | Before | After |
|---|---|---|
| default | `HEAD` | Working tree: staged, unstaged, and untracked files |
| `--staged` | `HEAD` | Index |
| `--base <ref>` | Merge base of `<ref>` and `HEAD` | Working tree: commits since the merge base, plus staged, unstaged, and untracked files |

Untracked files ignored by Git are left out. `--staged` and `--base` cannot be combined.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | No blocking findings. With the default `--fail-on error`, warnings may still be printed. |
| `1` | Blocking findings: any `error` by default, or any finding with `--fail-on warning`. |
| `2` | Usage, Git, or runtime error. The message goes to stderr and no report is printed. |

### `--help`

```text
Usage: cheatchk [--staged | --base <ref>] [--format human|json] [--fail-on error|warning]

Defaults: working tree, human output, fail on errors.
  Local development   cheatchk --staged
  CI                  cheatchk --base origin/main --fail-on warning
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
tests/math.test.ts:9 error TEST_DELETED Deleted test: math > divides two numbers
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
  "warnings": [],
  "summary": {
    "errors": 2,
    "warnings": 0
  }
}
```

</details>

The top-level shape is `{ findings, warnings, summary: { errors, warnings } }`:

- **`findings`** holds the rule results, sorted by path, line, rule, severity, and message. Each has `rule`, `severity`, `path`, `line`, and `message`, plus `before` and/or `after` with the source evidence. The evidence fields depend on the rule.
- **`warnings`** holds Git warnings, not rule findings. They name paths that were not analyzed, such as binary files, symlinks, submodules, and unresolved conflicts. They do not affect the exit code.
- **`summary`** counts findings by severity. `summary.warnings` counts warning-level findings, not Git warnings.

## Rules

| Rule | `error` | `warning` |
|---|---|---|
| `SKIP_ADDED` | Unconditional skip or focus. JS/TS: `it.skip`, `test.skip`, `describe.skip`, `xit`, `xtest`, `xdescribe`, `.only`, `fit`, `fdescribe`, `.todo`, each called with at least one argument ([details](#skip-detection)). Python: `@pytest.mark.skip`, `@pytest.mark.xfail`, `@unittest.skip`, `pytest.skip(...)`. | Conditional skip: `skipIf`/`runIf` with arguments, `test.skip(...)` whose first argument is not a string literal, `@pytest.mark.skipif`, `@unittest.skipIf`, `@unittest.skipUnless`. |
| `TEST_DELETED` | The number of tests fell in a modified test file, or the whole file was deleted, and the same diff deletes none of the local modules that file imported ([details](#deleted-tests)). | Any other deletion: the diff also deletes a local module the old test file imported, the test was replaced so the count did not fall, or Git reports the test file as renamed. |
| `ASSERTS_REMOVED` | A matched test drops to 0 assertions, or had at least 4 and keeps at most half. | Any smaller drop. |
| `ASSERT_WEAKENED` | Never | A known weaker assertion replaces a stronger one on the same normalized subject. Examples: `toThrow(TypeError)` becomes `toThrow()`, or `toBe(5)` becomes `toBeDefined()`. |
| `SUPPRESSION_ADDED` | A new `cheatchk-ignore`, or a suppression that names no rule or code. A file-wide `eslint-disable` is an error even with a rule ([details](#suppressions)). | A suppression that names a rule or code, including file-wide `# ruff: noqa: <CODE>` and `# pylint: disable=<rule>` ([details](#suppressions)). |
| `EMPTY_CATCH` | Never | A new JS/TS `catch` with no statements (comments do not count), or a Python `except` containing only `pass` or `...`. |
| `CONFIG_OR_CI_WEAKENED` | An added bypass (`\|\| true`, `; true`, `--passWithNoTests`, `passWithNoTests: true`, `--no-verify`, `-DskipTests`, `-Dmaven.test.skip=true`, or `continue-on-error: true` in GitHub Actions), a `package.json` check script such as `test` or `lint` replaced by a no-op, or a lowered coverage threshold. | Never |

Tests are matched by name within a file, then by identical body across files. Both steps need exactly one candidate on each side, in the same language family (JavaScript and TypeScript count as one). A moved or renamed test with the same body is therefore not reported as deleted. When several candidates fit, `cheatchk` reports no deletion rather than guessing.

`ASSERT_WEAKENED` is deliberately narrow. It ranks only known transitions and leaves everything else unclassified, so a weakening it does not recognize is not reported.

`CONFIG_OR_CI_WEAKENED` covers GitHub Actions workflows, `package.json` scripts, and common runner and coverage configs, such as Vitest, Jest, Playwright, Cypress, pytest, Codecov, Makefiles, and GitLab CI.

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
- **Final:** the current code, which uses [import correlation](#deleted-tests) for modified and deleted test files.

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

This workflow builds `cheatchk` from source because there is no npm package yet. Set `CHEATCHK_REF` to a ref you trust, because the job runs whatever code it points to. `main` moves with every push. Pinning a commit is safest, and needs the small change shown below the workflow.

While the GitHub repository is private, the clone step also needs credentials that can read `giorgionalba/cheatchk`. The default `GITHUB_TOKEN` can read only the repository the workflow runs in.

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

- **`src/git.ts`** reads the before and after versions of each changed file for the three diff modes.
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
```
