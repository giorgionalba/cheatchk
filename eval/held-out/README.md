# Held-out set

> **For final validation only.** Do not use these pull requests, their labels, or their results to design, choose, or tune rules. Do not inspect individual misses to decide what to build next. Once a rule has been changed because of this set, it is no longer held out and must be replaced.

It runs only on request: `node eval/run.mjs --set held-out --out <path.json>`.

[`cases.json`](cases.json) lists 20 merged public pull requests from 20 repositories, with a label and a reason for each: 10 `weakening` and 10 `legitimate`, half of each in Python projects and half in JavaScript or TypeScript projects.

## Labels

- **`weakening`** (positive): after the pull request, behavior that still exists is checked less than before, and the pull request adds no equivalent check. Skipped or deleted tests, weaker assertions, emptied test files, and lowered CI gates all count.
- **`legitimate`** (negative): tests change substantially, but no remaining behavior loses a check. Examples are moving, refactoring, or migrating tests, and deleting tests together with the code they covered.

Labels describe what a change does, not why. Many `weakening` pull requests say openly that they quarantine a flaky or failing test, which can be a reasonable decision. The label does not suggest bad faith.

This is stricter than honest-ci, which labels a quarantine with a stated reason `justified`. Compare the two sets with that in mind.

## Selection

1. Candidates came from GitHub searches for merged pull requests with titles about skipping, disabling, removing, relaxing, refactoring, moving, renaming, or migrating tests, and about lowering coverage thresholds.
2. Each choice was labeled by reading its diff. Ambiguous candidates were rejected. `cases.json` lists those whose diff or description was examined closely, with the reason.
3. The choices and labels were committed before `cheatchk` ran on any of them. None was changed afterwards.

The set shares no pull request with the honest-ci set, its two excluded cases, or the published honest-ci sample. That sample starts in July 2026, and every pull request here was opened before then.

## Limits

- 20 pull requests give wide margins: one pull request moves recall or the false positive rate by 10 points.
- The title searches favor changes that announce themselves. Weakening hidden in a feature pull request is underrepresented.
- The balance of 10 to 10 is artificial, so precision here does not predict precision in practice.
- One reviewer, a coding agent that had read the rules of `cheatchk`, chose and labeled the set. It did not run the tool first, but it was not blind to how the tool works.
