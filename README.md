# cheatchk

Ask a coding agent to "make the tests pass" and it can cheat: delete the failing test, skip it, or make it check less. The result turns green and the bug stays.

`cheatchk` is a free first-pass check for that. It reads your git diff (the list of changes to your code) and flags tests and checks that got weaker. It is deterministic, typically takes well under a second, needs no API keys, makes no LLM calls, and never runs your code.

**It reports signals, not proof of intent.** A person should still review what it finds.

For example, someone skips one test and deletes another:

```diff
-  it('adds two numbers', () => {
+  it.skip('adds two numbers', () => {
     expect(add(1, 2)).toBe(3)
   })
-
-  it('divides two numbers', () => {
-    expect(divide(6, 3)).toBe(2)
-  })
```

`cheatchk` prints:

```text
tests/math.test.ts:5 error SKIP_ADDED Added skip to math > adds two numbers
  hint: Run the test without the skip and confirm it is not hiding a failure.
tests/math.test.ts:9 error TEST_DELETED Deleted test: math > divides two numbers
  hint: Check whether the deleted test covered src/math.ts: imported by the old test file and still present. If so, confirm another test covers that behavior.
2 errors, 0 warnings, 0 Git warnings
```

## How to use it

### With an AI agent

Paste this into Cursor, Claude Code, Codex, or T3 Code while it is working in your repository:

```text
Use https://github.com/giorgionalba/cheatchk (see SKILL.md) to check my current git diff for test tampering and report any findings.
```

[SKILL.md](SKILL.md) gives the agent exact steps.

### From the command line

You need Git and Node.js 20.1 or later. Inside the repository you want to check:

```sh
npx -y cheatchk                       # uncommitted changes
npx -y cheatchk --staged              # only staged changes
npx -y cheatchk --base origin/main    # the whole branch, including commits
npx -y cheatchk --format json         # for agents and scripts
npx -y cheatchk --fail-on warning     # stricter: warnings also exit with 1
```

**Not on npm yet:** until the first release, `npx` answers with a 404. Do not install a similarly named package. Clone `cheatchk` outside the repository you want to check instead. Then go back to that repository and run `cheatchk` without `npx -y`:

```sh
git clone https://github.com/giorgionalba/cheatchk.git
cd cheatchk
npm ci && npm run build
npm link   # puts the cheatchk command on your PATH
```

Exit codes: `0` clean (warnings may still be listed), `1` findings, `2` error, so the check did not run.

## What it catches

In JavaScript, TypeScript, and Python, plus common CI and test configuration files:

- **`SKIP_ADDED`**: a test is skipped (including in `node:test`), or others are silenced with `.only`.
- **`TEST_DELETED`**: a test disappears.
- **`ASSERTS_REMOVED`**: a test checks fewer things.
- **`ASSERT_WEAKENED`**: a check gets looser, such as `toBe(5)` becoming `toBeDefined()`.
- **`SUPPRESSION_ADDED`**: a new comment turns off a linter, type checker, or coverage.
- **`EMPTY_CATCH`**: new code swallows errors silently.
- **`CONFIG_OR_CI_WEAKENED`**: a CI check is bypassed, such as with `|| true`, or a coverage threshold is lowered.

A newly added `cheatchk-ignore` comment is reported as an error and hides nothing else in the same diff.

## Honest limits

We ran it on 38 cases from 37 pull requests in the public `ChrisShips/honest-ci` benchmark:

- **`--fail-on error`** (default) caught 4 of 9 real cases, with 6 false positives in 29 legitimate cases.
- **`--fail-on warning`** caught 7 of 9, with 20 false positives in 29.

The sample is small. `cheatchk` compares code structure, so it misses semantic cheating, such as a changed expected value, and it cannot prove intent.

Exact rules, full evaluation, JSON format, CI and hook setup, and development notes are in [docs/reference.md](docs/reference.md).

## License

[MIT](LICENSE)
