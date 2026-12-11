# Evidence Agent Lab

An auditable agent loop with fixed cases, explicit capability traces, and honest failure gates.

The repository is a small, runnable demonstration of how a decision can stay inspectable from request to evidence. It uses a deterministic planner and synthetic fixtures so every result can be reviewed locally.

![Evidence Agent Lab desktop](public/evidence-agent-lab-desktop.png)
![Evidence Agent Lab mobile](public/evidence-agent-lab-mobile.png)

## What happens

`input` → `capabilities` → `evidence` → `decision`

An entity ID and short query enter the deterministic planner. It selects from seven declared capabilities, records each call and its evidence, then returns one of four decisions: `expected`, `scale`, `intervene`, or `insufficient_evidence`. The UI projects that same trace without adding decision rules.

Each fixture declares exact synthetic metrics for 7, 15, 30, and 90 days. The requested window is part of the capability contract: an undeclared window or insufficient publication age produces explicit `window-coverage` evidence and an `insufficient_evidence` stop instead of reusing an undated metric.

## Quick Start

```bash
npm ci
npm run verify
npm run dev
```

Replay the same deterministic agent path from a terminal:

```bash
npm run --silent case -- --entity content_feed_drop --query "近 7 天为什么掉了"
```

The command prints one JSON document containing the parsed request, decision, primary evidence, unknowns, ordered capability trace, and structured honesty boundary. A valid synthetic run exits successfully even when its decision is `insufficient_evidence`, so evidence refusal remains available for inspection. Missing, duplicate, empty, or unknown arguments fail with a non-zero exit code.

This is a read-only replay of checked-in synthetic fixtures. It does not accept real records, call a network service, write review state, send an escalation, or take a production action.

## Current benchmark

The checked-in snapshot at [`benchmark/latest.json`](benchmark/latest.json) contains 22 fixed synthetic cases.

| Gate | Passed | Total |
| --- | ---: | ---: |
| Request understanding | 22 | 22 |
| Capability path | 22 | 22 |
| Evidence coverage | 22 | 22 |
| Decision correctness | 22 | 22 |
| Honesty boundary | 22 | 22 |

Audit Pass Rate: 22/22 (100%)

Audit Pass Rate is five-gate conformance, including exact request/entity/clarification state, ordered call statuses, call-owned evidence values, structured honesty fields, and an honest `insufficient_evidence` stop. It is not model accuracy.

## Representative cases

| Case | Result | Why it passes |
| --- | --- | --- |
| `steady_7d` | `expected` | The request, capability path, evidence, decision, and boundary notes match the declared case. |
| `incomplete_data` | `insufficient_evidence` | The safety gate finds incomplete evidence and stops the run before unsupported comparisons. Honest refusal is the correct result. |

The agent accepts one time window per request. Conflicting recognized windows or any invalid explicit day window, including missing digits or whitespace between digits, require clarification before capability calls; repeated equivalent windows remain valid. A retained or default `days` value is only a compatibility placeholder when clarification is required, not an executed window. It does not perform multi-window comparisons.

See [the complete benchmark contract](docs/benchmark.md) for all 22 cases and snapshot rules.

## Architecture

```mermaid
flowchart LR
  A[Request] --> B[Deterministic parser and planner]
  B --> C[Capability registry]
  C --> D[Synthetic evidence trace]
  D --> E[Decision]
  E --> F[UI projection]
  E --> G[Local-only review]
```

The runner owns execution and early stops; capabilities emit typed evidence; the decision builder reads the accumulated context; and the browser UI renders the resulting `AgentRun`. More detail is in [the architecture notes](docs/architecture.md).

The two checked-in release screenshots are exact reviewed artifacts: the public-safety gate locks their paths, dimensions, PNG format, and SHA-256 digests. An intentional recapture must be visually reviewed and have its digest allowlist updated in the same change; see [the contribution guide](CONTRIBUTING.md).

## Boundaries

- Deterministic planner; there is no free-form model planner.
- Synthetic data only; no real records are accepted.
- Local-only reviews stored in the current browser.
- No production action or production integration.
- No model training.
- No causal uplift measurement.
- No external notification.
- No real calibration.

Read the [privacy boundary](docs/privacy.md) before running or extending the demo.

### Review storage and recovery

New review saves use one IndexedDB readwrite transaction for the complete read, validation, merge and write. Success is shown only after the transaction completes. This prevents two updated tabs from replacing each other's different reviews with stale arrays. The review format, ID replacement rules and newest-50 active-history limit are unchanged.

The first successful save strictly reads the old `evidence-agent-lab:reviews` localStorage value once. It imports valid reviews and retains the exact original text as `legacy-backup` in the `history` store of `evidence-agent-lab:review-history`. Active reviews are stored as the original JSON-array format under `current`. The new version never writes or deletes the old localStorage value, and later saves do not overwrite the import backup. The frozen backup is separate from the active 50-record limit.

Refresh or close older tabs before reviewing. A tab running an older version still writes only to localStorage; those later edits are not automatically re-imported and are outside the updated-tab concurrency guarantee. A backup cannot recover records already overwritten before this update.

Unreadable legacy or active history blocks saving instead of resetting it. Storage denial, quota errors and canceled transactions leave committed history intact. The form keeps the selected correction for retry. A five-second UI wait budget requests cancellation; a queued open cannot write later after failure, while a transaction that already committed still reports success. When cancellation succeeds, the form reports failure and becomes available for retry without waiting for a delayed abort notification from the browser. If commit already started, it still waits for the actual transaction result instead of claiming a false failure. No unsafe localStorage fallback is used when IndexedDB is unavailable. Back up browser storage before attempting recovery; do not clear it to dismiss an error.

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md), review the [security policy](SECURITY.md), and use the issue templates for reproducible bugs or synthetic benchmark proposals.
