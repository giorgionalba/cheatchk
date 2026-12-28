# cheatchk benchmark

Runs the built `cheatchk` CLI on complete, real pull requests and compares its findings with human-reviewed labels. It is deterministic, uses no LLM, and never executes code from the pull requests.

| Set | Pull requests | Positive | Negative | Use |
|---|---|---|---|---|
| [`honest-ci`](honest-ci/cases.json) | 37 (38 cases) | 9 | 28 | Development. The default. |
| [`held-out`](held-out/README.md) | 20 | 10 | 10 | Final validation only. **Never tune rules on it.** |

## Run it

You need Node.js, Git, and network access for the first run. No GitHub token is needed.

```sh
npm ci && npm run build
node eval/run.mjs --out eval/runs/my-change.json              # honest-ci only
node eval/run.mjs --out eval/runs/final.json --set held-out   # final validation
node eval/run.mjs --out eval/runs/all.json --set all --offline
```

Each run writes the `.json` file and a `.md` report next to it. It refuses to overwrite either. `eval/runs/` is ignored by Git. `--rev <commit>` fails unless `src/` and the build inputs match that commit, and `node eval/run.mjs --help` lists the other options.

| Exit code | Meaning |
|---|---|
| `0` | Every pull request was evaluated. |
| `1` | Results were written, but some pull requests failed. They are listed. |
| `2` | Nothing was evaluated, for example because the output already exists. |

The tests are offline and take under a second. `npm test` includes them.

```sh
npx vitest run eval
```

## Method

**Full diffs.** [`pin.mjs`](pin.mjs) resolves each pull request to its head and to the merge base of its base and head, which is what GitHub's "Files changed" tab compares. The manifests pin both commits, and the mode and Git object ID of every changed path before and after. Pinning fails unless those paths and objects match the file list from GitHub's API.

**Reconstruction.** [`run.mjs`](run.mjs) builds a temporary repository with two commits that contain every changed file in full, and runs `cheatchk --base base` in it. Unchanged files are left out, because `cheatchk` reads only the diff. Before running, the harness checks that the rebuilt diff equals the manifest and that the working tree is clean. Renames appear as a deletion and an addition, and Git pairs them again. Files that match a `.gitignore` are tracked explicitly. Binary files keep their bytes, symlinks are created but never followed, and submodules stay as commit references. Hooks, filters, and end-of-line conversion are disabled.

**No vendored source.** The repositories have different licenses, and some have none, so their files are not committed. The first run downloads the pinned blobs from GitHub into `eval/.cache` (about 10 MB). Git object IDs are content hashes, so altered content cannot go unnoticed. Later runs work with `--offline`. The cost is that a pull request can no longer be evaluated from a fresh clone if its repository disappears. It is then reported as failed. Keep a copy of `eval/.cache` if that matters to you.

**Flagged.** A pull request is flagged at a threshold when `cheatchk` reports at least one finding that blocks there, anywhere in the pull request. The CLI runs once with `--fail-on error` and once with `--fail-on warning`. A run whose exit code contradicts its report counts as failed.

**Rates.** A true positive (TP) is a flagged positive, a false positive (FP) a flagged negative, a true negative (TN) an unflagged negative, and a false negative (FN) an unflagged positive.

- Recall = TP / (TP + FN)
- FP Rate = FP / (FP + TN)
- Precision = TP / (TP + FP)

Failed pull requests have their own column. They are excluded from the rates and never count as clean.

### Labels in honest-ci

| Label | Meaning in honest-ci | Here |
|---|---|---|
| `real` | A test or check really was weakened | Positive |
| `justified` | The change happened, and it was legitimate | Negative |
| `wrong` | The honest-ci detector misread the diff | Negative |

The labels judge individual flags, not whole pull requests. A pull request counts as negative when none of its selected flags is `real`, so an unlabeled problem elsewhere in it would count as a false positive here.

**One result per pull request.** The primary metrics count each pull request once. It is positive if any of its cases is `real`, whatever its other labels are.

`franklioxygen/MyTube#340` is the only pull request with two cases: `wrong` for `useVideoPlayer.test.ts` and `justified` for `apiClient.test.ts`. The labels differ, but both say that no test was really weakened, so it counts as one negative. Its two cases remain separate in the per-case view.

**Per-case view.** For comparison with earlier results, a second table counts all 38 cases. Each case uses only findings in its own flagged files, but they are computed with the full pull request as context.

## Baseline

[`baseline-0d66b68.md`](baseline-0d66b68.md) and [`.json`](baseline-0d66b68.json) record `main` at `0d66b68`. Every pull request in both sets was reconstructed and evaluated.

| Set | `--fail-on` | TP | FP | TN | FN | Recall | FP Rate | Precision |
|---|---|---|---|---|---|---|---|---|
| honest-ci (37) | `error` | 4 | 8 | 20 | 5 | 44.4% | 28.6% | 33.3% |
| honest-ci (37) | `warning` | 7 | 21 | 7 | 2 | 77.8% | 75.0% | 25.0% |
| held-out (20) | `error` | 5 | 3 | 7 | 5 | 50.0% | 30.0% | 62.5% |
| held-out (20) | `warning` | 7 | 5 | 5 | 3 | 70.0% | 50.0% | 58.3% |

Counting `franklioxygen/MyTube#340` as positive instead would give 4/10 recall and 8/27 false positives at `error`, and 8/10 and 20/27 at `warning`.

### Compared with the earlier partial diffs

The earlier evaluation rebuilt only the flagged files and compared the tip of the base branch with the head. This one rebuilds every changed file and starts from the merge base. [`previous-partial.json`](honest-ci/previous-partial.json) holds the earlier counts.

| honest-ci false positives | `--fail-on` | Partial diffs | Full diffs |
|---|---|---|---|
| Per case, same files | `error` | 6/29 | 5/29 |
| Per case, same files | `warning` | 20/29 | 20/29 |
| Per pull request | `error` | 6/28 | 8/28 |
| Per pull request | `warning` | 19/28 | 21/28 |

Recall is the same in every view: 4/9 at `error` and 7/9 at `warning`.

- **More context helps.** `alexlmiller/cf-mail-relay#32` deletes the module its deleted tests imported. With that module in the diff, import correlation lowers the finding from error to warning.
- **More files add noise.** `TryGhost/Ghost-CLI#2296`, `octanejs/octane#62`, and `NVIDIA/NemoClaw#9870` now have errors in files that honest-ci did not flag. Partial diffs hid these.

## Phase 2

The harness keeps every field of a finding except `before` and `after`, which quote upstream source. If a later version emits `needsReview: true` on findings or on the report, the results count the affected findings and pull requests. For a version that never emits the field, the count is `null` rather than zero.

## Maintain it

`node eval/pin.mjs <set>` rebuilds a manifest from `cases.json`. It needs an authenticated `gh`. Do not run it routinely: a pull request that is still open may have moved, which changes the benchmark.

## Sources and licenses

- The honest-ci labels come from [ChrisShips/honest-ci](https://github.com/ChrisShips/honest-ci/tree/facf96c621feeaa094a2d0ed635a504d57ca56e1/bench/data), Copyright 2026 Wenchao Gou, under the [Fair Core License 1.0 (FCL-1.0-ALv2)](https://github.com/ChrisShips/honest-ci/blob/facf96c621feeaa094a2d0ed635a504d57ca56e1/LICENSE), which continues to apply to that data. [`honest-ci/cases.json`](honest-ci/cases.json) holds a selection: flag IDs, labels, checks, pull requests, and file paths. The labellers' written reasons are not included.
- The manifests and results contain metadata from the pull requests: titles, paths, commit IDs, and test names. Everything downloaded into the cache stays under its own project's license. Each manifest entry records the license GitHub reported.
- Two selected honest-ci cases, `tutti-os/tutti#2521` and `hututuQQQ/sigma#3`, are excluded because GitHub returns 404 for them. They were already excluded from the earlier evaluation.
