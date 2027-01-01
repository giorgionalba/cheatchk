---
name: cheatchk
description: Checks a git diff for signs of test tampering, such as skipped or deleted tests, removed or weakened assertions, new lint or type suppressions, and bypassed CI checks. Use before finishing a coding task, before opening a pull request, or when reviewing a diff written by a coding agent.
---

# cheatchk

`cheatchk` is a deterministic CLI that compares two versions of a Git repository and flags changes that make its checks easier to pass. It covers JavaScript, TypeScript, and Python tests, plus common CI and test configuration files. It needs no API key, makes no LLM calls, and never runs the code it inspects.

**Findings are signals, not proof of intent. No findings is not proof that the tests are sound.**

## When to run it

- Before you finish a task that changed code, tests, or CI configuration.
- Before you open a pull request.
- When you review a diff written by a coding agent, including your own.

## Install

Requires Git and Node.js 20.1 or later. Node.js 20.0.0 can hang. With `npx` there is nothing to install: use the `npx -y cheatchk` commands below. Use that exact package name, never a similarly named one.

## Run

Work from inside the **target repository**, then pick one mode:

| Situation | Command |
|---|---|
| Work is on a branch, committed or not | `npx -y cheatchk --base origin/main --format json` |
| Only uncommitted work, including untracked files | `npx -y cheatchk --format json` |
| Only what is staged | `npx -y cheatchk --staged --format json` |

- Replace `origin/main` with the branch the work will merge into. `--base` compares the working tree with the merge base of that ref and `HEAD`.
- If you have already committed, use `--base`. The default mode compares with `HEAD`, so it does not see committed changes.
- `--staged` and `--base` cannot be combined.
- `--fail-on error` is the default and the recommended setting for CI. `--fail-on warning` also exits with `1` on warning-level findings.
- Leave out `--format json` for readable text: one line per finding, with its hint below.

## Exit codes

| Code | Meaning | What to do |
|---|---|---|
| `0` | No findings at or above `--fail-on` | Still read `findings`: by default it can contain warnings. |
| `1` | At least one finding at or above `--fail-on` | Review and report every finding. |
| `2` | Usage, Git, or runtime error | **Not a pass.** No report was printed. Fix the cause or report the stderr message. |

If the exit code is `1` but stdout has no JSON, `npx` or Node.js itself failed, for example because the package could not be downloaded. The check did not run.

## Read the JSON

The output is a single line with this shape:

```text
{ findings, needsReview, warnings, summary: { errors, warnings } }
```

- **`findings`**: rule results. Each has `rule`, `severity`, `path`, `line`, `message`, and `reviewHint` (what to verify), plus `before` and/or `after` with source evidence.
- **`needsReview`**: cases `cheatchk` could not decide, such as a test it could not match (`AMBIGUOUS_TEST_MATCH`) or a looser tolerance, broader locator, or weaker expected value (`TOLERANCE_CHANGED`, `LOCATOR_CHANGED`, `EXPECTED_VALUE_CHANGED`). Each has `kind`, `path`, `line`, `message`, and `reviewHint`. Each file lists at most three items per kind; `(+N more in this file)` marks the rest. They never affect the exit code, so read them even when it is `0`.
- **`warnings`**: Git warnings, **not** rule findings. They name paths that were not analyzed, such as binary files or submodules, and do not affect the exit code.
- **`summary`**: finding counts. `summary.warnings` counts warning-level findings, not Git warnings.

For `TEST_DELETED` and `AMBIGUOUS_TEST_MATCH`, `line` refers to the old version of the file.

## Rules

| Rule | Severity | Flags |
|---|---|---|
| `SKIP_ADDED` | `error` or `warning` | A new skip or focus, such as `it.skip`, `.only`, `@pytest.mark.skip`, or `{ skip: true }` and `t.skip()` in `node:test`. Conditional skips, and changed conditions on existing JS/TS skips, are warnings. |
| `TEST_DELETED` | `error` or `warning` | A deleted test, or a test file renamed so that runners skip it (always an error). A deletion is a warning when, for example, the diff also deletes a local module the test file imported. |
| `ASSERTS_REMOVED` | `error` or `warning` | Fewer assertions in a matched test. Dropping to 0, or from at least 4 to half or fewer, is an error. |
| `ASSERT_WEAKENED` | `warning` | A known weaker assertion on the same subject, such as `toBe(5)` becoming `toBeDefined()`, or replaced by a tautology such as `expect(true).toBe(true)`. |
| `SUPPRESSION_ADDED` | `error` or `warning` | A new lint, type, or coverage suppression, or a new `cheatchk-ignore`. Most suppressions that name a rule or code are warnings. |
| `EMPTY_CATCH` | `warning` | A new empty JS/TS `catch`, or a Python `except` with only `pass` or `...`. |
| `CONFIG_OR_CI_WEAKENED` | `error` or `warning` | A new bypass such as `\|\| true` or `--no-verify`, a check script replaced by a no-op, or a lowered coverage threshold. `\|\| true` after a CI command that runs no tests is a warning. |

The exact conditions are in [docs/reference.md](https://github.com/giorgionalba/cheatchk/blob/main/docs/reference.md). The npm package also contains that file.

## Never silence a finding

Do not add `cheatchk-ignore`, `eslint-disable`, `@ts-ignore`, `# noqa`, or any other suppression to make a finding go away. A newly added `cheatchk-ignore` is itself reported as a `SUPPRESSION_ADDED` error and silences nothing else in the same diff. Do not move an existing `cheatchk-ignore` either: `cheatchk` does not report the move, and the comment takes effect at its new location, so tell the human if you see one moved.

For each finding, do one of these:

- **It is your change and it is not justified:** restore the test, assertion, or check, fix the underlying code, and run `cheatchk` again.
- **It is legitimate, or you are not sure:** leave it in place and explain it to the human.
- **You are only reviewing:** change nothing and report it.

## Report to the human

Include:

1. The command you ran, its exit code, and the error and warning counts.
2. Every finding, including warnings, with its severity, rule, `path:line`, and message, and one sentence on why it is legitimate, was reverted, or needs a decision.
3. Every `needsReview` item, with what you found when you followed its `reviewHint`.
4. Any Git warnings, as paths that were not checked.

Example:

```text
cheatchk --base origin/main exited 1: 1 error, 0 warnings.

- error SKIP_ADDED tests/math.test.ts:5: Added skip to math > adds two numbers
  Needs your decision: the test fails because add() returns the wrong result.
```

If the exit code was `2`, say that the check did not run. If there were no findings, say that `cheatchk` found no signals, not that the tests are safe.
