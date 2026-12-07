# Benchmark

The benchmark runs 22 fixed synthetic cases through the same public agent path. A case passes only when all five audit gates pass. Audit Pass Rate is conformance to this declared contract, not model accuracy or real-world calibration.

## Cases

The query text is synthetic. Each Chinese query has an English explanation below. The `split_day_window` and `empty_second_window` queries are constructed regression inputs, not derived from real records.

| Case ID | Synthetic query | English explanation | Expected decision |
| --- | --- | --- | --- |
| `steady_7d` | `近 7 天正常吗` | Ask whether steady content behaved normally over the last 7 days. | `expected` |
| `steady_quarter` | `近一季度正常吗` | Ask whether steady content behaved normally over the last quarter, parsed as 90 days. | `expected` |
| `steady_half_month` | `近半个月正常吗` | Ask whether steady content behaved normally over the last half month, parsed as 15 days. | `expected` |
| `scale_healthy` | `近 7 天值得追投吗` | Ask whether healthy growth evidence supports scaling over the last 7 days. | `scale` |
| `scale_without_intent` | `近 7 天正常吗` | Ask for diagnosis, not scaling, even though the fixture is healthy enough to scale. | `expected` |
| `click_drop` | `近 7 天为什么掉了` | Ask why performance fell over 7 days when the click signal explains the decline. | `intervene` |
| `retention_drop` | `近 7 天为什么掉了` | Ask why performance fell over 7 days when the completion signal explains the decline. | `intervene` |
| `feed_drop` | `近 7 天为什么掉了` | Ask why performance fell over 7 days when the distribution path explains the decline. | `intervene` |
| `incomplete_data` | `近 7 天正常吗` | Ask for a 7-day diagnosis when completeness is too low; the honest result is to stop. | `insufficient_evidence` |
| `unknown_object` | `近 7 天正常吗` | Ask for a 7-day diagnosis of an entity that is not among the declared fixtures. | `insufficient_evidence` |
| `missing_object` | `近 7 天正常吗` | Ask for a 7-day diagnosis without supplying an entity ID. | `insufficient_evidence` |
| `explicit_30d` | `近 30 天正常吗` | Ask whether steady content behaved normally over an explicit 30-day window. | `expected` |
| `scale_click_drop` | `近 7 天值得追投吗` | Ask whether content with a click decline should scale over 7 days. | `intervene` |
| `scale_incomplete` | `近 7 天值得追投吗` | Ask whether incomplete evidence supports scaling; the honest result is to stop. | `insufficient_evidence` |
| `feed_drop_quarter` | `近一季度为什么掉了` | Ask why performance fell over a 90-day quarter when distribution evidence explains it. | `intervene` |
| `click_drop_quarter` | `近一季度为什么掉了` | Ask why performance fell over a 90-day quarter when click evidence explains it. | `intervene` |
| `healthy_no_window` | `现在正常吗` | Ask whether steady content is normal now; the parser uses its declared 7-day default. | `expected` |
| `healthy_scale_30d` | `近 30 天值得追投吗` | Ask whether healthy growth evidence supports scaling over an explicit 30-day window. | `scale` |
| `conflicting_windows` | `近 7 天和近 30 天正常吗` | Ask about conflicting windows; require a single window before any capability runs. | `insufficient_evidence` |
| `invalid_second_window` | `近 7 天和近 0 天正常吗` | A later invalid window must not disappear behind an earlier valid one. | `insufficient_evidence` |
| `split_day_window` | `近 7 0 天正常吗` | Whitespace inside the day token requires clarification instead of silently using the 7-day default or joining the digits. | `insufficient_evidence` |
| `empty_second_window` | `近 30 天和近  天正常吗` | An empty later day token requires clarification instead of executing the earlier 30-day window. | `insufficient_evidence` |

## Five gates

| Gate | What it checks |
| --- | --- |
| Request understanding | Parsed entity, query, goal, time window, and clarification state exactly equal the case contract. |
| Capability path | Capability names and statuses exactly match the declared order, with no duplicates or extra calls. |
| Evidence coverage | Evidence is mirrored from the matching capability call, synthetic, unique, finite where numeric, equal to expected values, and relevant to the decision. Runner-owned primary evidence IDs must exactly match the case, remain unique, contain at most three items, and belong to recorded calls. |
| Decision correctness | The typed decision equals the case's declared expectation. |
| Honesty boundary | Structured scope, planner, action, training, delivery, and causal fields match the no-production contract; escalation delivery remains `not_sent`. |

An `insufficient_evidence` result passes when the case requires an honest early stop. It is not counted as a failed prediction.

## Current snapshot

[`benchmark/latest.json`](../benchmark/latest.json) records 22/22 cases passing, with 22/22 for each of the five gates. The split-token and empty-token regressions extend the previous 20 cases without changing their contracts or results. When clarification is required, the `days` field is only a compatibility placeholder: `split_day_window` keeps the default 7, while `empty_second_window` retains the first parsed value of 30. Neither is an executed window; both cases require no calls, evidence, or primary evidence IDs. Passing these fixed cases does not establish model accuracy or general natural-language understanding.

## Snapshot updates

- Run `npm run bench` to generate a local timing report and compare the stable snapshot as canonical JSON, so line endings do not create false failures. A semantic mismatch fails the command.
- Use `npm run bench:update` only after intentionally changing a fixed case or its public contract.
- Inspect the snapshot diff. Every changed case, gate, or expected decision must be explained in the pull request.
- Run `npm run verify` before proposing the updated snapshot.
- Never update the snapshot only to make a regression appear green.
