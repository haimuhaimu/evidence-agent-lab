"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { runEvidenceAgent } from "../agent/run-agent";
import type { AgentRun, Decision, Evidence } from "../core/types";
import { SYNTHETIC_ENTITIES } from "../data/synthetic-entities";
import { createReview, REVIEW_STORAGE_KEY, UnreadableReviewHistoryError } from "../review/feedback-store";
import { ReviewStorageUnavailableError, saveReviewTransaction } from "../review/transactional-store";
import styles from "./agent-workspace.module.css";
import { TraceView } from "./trace-view";
import { buildAgentViewModel, isReviewCurrent } from "./view-model";

const EXAMPLES = [
  {
    label: "Steady check",
    entityId: "content_steady",
    query: "近 7 天正常吗",
  },
  {
    label: "Scale check",
    entityId: "content_scale",
    query: "近 7 天值得追投吗",
  },
  {
    label: "Feed drop",
    entityId: "content_feed_drop",
    query: "近 7 天为什么掉了",
  },
  {
    label: "Incomplete evidence",
    entityId: "content_incomplete",
    query: "近 7 天正常吗",
  },
] as const;

const DECISION_OPTIONS: ReadonlyArray<{ value: Decision; label: string }> = [
  { value: "expected", label: "Expected" },
  { value: "scale", label: "Worth scaling" },
  { value: "intervene", label: "Needs intervention" },
  { value: "insufficient_evidence", label: "Insufficient evidence" },
];

function evidenceValue(value: Evidence["value"]): string {
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }

  return String(value);
}

function correctionChoice(run: AgentRun): Decision {
  return DECISION_OPTIONS.find((option) => option.value !== run.decision)?.value
    ?? "expected";
}

export function AgentWorkspace({ auditPassRate }: { auditPassRate: number }) {
  const initialRun = useMemo(() => runEvidenceAgent({
    entityId: "content_feed_drop",
    query: "近 7 天为什么掉了",
  }), []);
  const [entityId, setEntityId] = useState(initialRun.request.entityId);
  const [query, setQuery] = useState(initialRun.request.query);
  const [run, setRun] = useState(initialRun);
  const [correctedDecision, setCorrectedDecision] = useState<Decision>(
    correctionChoice(initialRun),
  );
  const [reviewStatus, setReviewStatus] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const view = buildAgentViewModel(run);
  const auditPercent = Math.round(auditPassRate * 100);
  const correctionOptions = DECISION_OPTIONS.filter(
    (option) => option.value !== run.decision,
  );
  const reviewCurrent = isReviewCurrent(run, { entityId, query });

  function execute(nextEntityId = entityId, nextQuery = query) {
    if (saving.current) return;
    try {
      const nextRun = runEvidenceAgent({
        entityId: nextEntityId,
        query: nextQuery,
      });
      setRun(nextRun);
      setCorrectedDecision(correctionChoice(nextRun));
      setReviewStatus("");
      setError("");
    } catch {
      setError("The local run could not be completed. Check the request and try again.");
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    execute();
  }

  function applyExample(example: (typeof EXAMPLES)[number]) {
    if (saving.current) return;
    setEntityId(example.entityId);
    setQuery(example.query);
    setReviewStatus("");
  }

  async function storeReview(verdict: "accurate" | "needs_correction") {
    if (saving.current) return;
    if (!reviewCurrent) {
      setReviewStatus("Run the changed request before reviewing it.");
      return;
    }

    saving.current = true;
    setIsSaving(true);
    setReviewStatus("Saving review… waiting for browser storage if needed.");
    const controller = new AbortController();
    // A UI wait budget. The save reports the actual transaction outcome after cancellation.
    const waitTimer = setTimeout(() => controller.abort(), 5000);
    try {
      const selectedLabel = DECISION_OPTIONS.find(
        (option) => option.value === correctedDecision,
      )?.label;
      const record = createReview({
        run,
        verdict,
        ...(verdict === "needs_correction" ? { correctedDecision } : {}),
        note: verdict === "accurate"
          ? "Marked accurate in the local review workspace."
          : `Reviewer selected ${selectedLabel ?? correctedDecision}.`,
        groupFeedback: "unreviewed",
        createdAt: new Date().toISOString(),
      });

      await saveReviewTransaction(window.indexedDB, () => window.localStorage.getItem(REVIEW_STORAGE_KEY), record, controller.signal);
      setReviewStatus("Saved only in this browser.");
    } catch (saveError) {
      setReviewStatus(saveError instanceof UnreadableReviewHistoryError || saveError instanceof ReviewStorageUnavailableError
        ? saveError.message
        : controller.signal.aborted
          ? "Review not saved: browser storage took too long. Your selection is still here; close older tabs and retry."
          : "Review could not be saved in this browser. Your selection is still here; check browser storage permissions or space, then retry.");
    } finally {
      clearTimeout(waitTimer);
      saving.current = false;
      setIsSaving(false);
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          <p className={styles.eyebrow}>Open source evidence agent</p>
          <h1>Audit the path, then judge the decision.</h1>
          <p className={styles.heroSummary}>
            Run a deterministic evidence path and inspect every capability call before accepting the decision.
          </p>
        </div>
        <div className={styles.auditMetric} aria-label={`Current audit pass rate ${auditPercent} percent`}>
          <span>Current Audit Pass Rate</span>
          <strong>{auditPercent}%</strong>
          <small>Built from benchmark/latest.json</small>
        </div>
      </header>

      <section className={styles.workspace} aria-labelledby="workspace-title">
        <div className={styles.workspaceIntro}>
          <h2 id="workspace-title">Run the synthetic workspace</h2>
          <p>One request enters. One auditable decision returns.</p>
        </div>

        <div className={styles.workspaceGrid}>
          <form className={styles.runner} onSubmit={handleSubmit}>
            <div className={styles.field}>
              <label htmlFor="entity-id">Synthetic entity</label>
              <select
                id="entity-id"
                value={entityId}
                disabled={isSaving}
                onChange={(event) => { if (!saving.current) { setEntityId(event.target.value); setReviewStatus(""); } }}
              >
                {SYNTHETIC_ENTITIES.map((entity) => (
                  <option key={entity.id} value={entity.id}>
                    {entity.id}
                  </option>
                ))}
              </select>
              <p className={styles.helper}>Six declared fixtures. No production data.</p>
            </div>

            <div className={styles.field}>
              <label htmlFor="query">Query</label>
              <input
                id="query"
                name="query"
                value={query}
                disabled={isSaving}
                onChange={(event) => { if (!saving.current) { setQuery(event.target.value); setReviewStatus(""); } }}
                aria-describedby="query-help"
                required
              />
              <p className={styles.helper} id="query-help">
                The parser supports diagnosis, scale intent, and declared time windows.
              </p>
            </div>

            <div className={styles.examples} aria-label="Example queries">
              <span>Examples</span>
              <div>
                {EXAMPLES.map((example) => (
                  <button
                    type="button"
                    className={styles.exampleButton}
                    key={example.label}
                    disabled={isSaving}
                    onClick={() => applyExample(example)}
                  >
                    {example.label}
                  </button>
                ))}
              </div>
            </div>

            <button className={styles.runButton} type="submit" disabled={isSaving}>
              Run analysis
            </button>
            {error ? <p className={styles.error} role="alert">{error}</p> : null}
          </form>

          <section className={styles.result} aria-labelledby="decision-title" aria-live="polite">
            <div className={styles.decisionHeader}>
              <div>
                <span className={styles.decisionKey}>Decision</span>
                <h2 id="decision-title">{view.title}</h2>
              </div>
              <code>{view.decision}</code>
            </div>
            <p className={styles.decisionSummary}>{view.summary}</p>
            <p className={styles.reviewedRequest}>
              Reviewing <code>{view.reviewedRequest.entityId || "no entity selected"}</code>
              <span>{view.reviewedRequest.query}</span>
            </p>

            <div className={styles.evidenceBlock}>
              <h3>Primary evidence</h3>
              <ul>
                {view.primaryEvidence.map((evidence) => (
                  <li key={evidence.id}>
                    <div>
                      <strong>{evidence.claim}</strong>
                      <span>{evidence.source}, {evidence.confidence} confidence</span>
                    </div>
                    <code>{evidenceValue(evidence.value)}</code>
                  </li>
                ))}
              </ul>
            </div>

            {view.unknowns.length > 0 ? (
              <div className={styles.evidenceGaps} role="status">
                <h3>Evidence gaps</h3>
                <ul>
                  {view.unknowns.map((unknown) => <li key={unknown}>{unknown}</li>)}
                </ul>
              </div>
            ) : null}

            <div className={styles.nextAction}>
              <h3>Next action</h3>
              <p>{view.falsification[0] ?? "Rerun after adding a declared synthetic evidence source."}</p>
            </div>

            <details className={styles.traceDetails}>
              <summary>Capability trace <span>{view.traceCount} calls</span></summary>
              <TraceView run={run} />
            </details>

            <fieldset className={styles.reviewControls} disabled={!reviewCurrent || isSaving} aria-busy={isSaving}>
              <legend>Review this run</legend>
              <div className={styles.reviewRow}>
                <button type="button" onClick={() => storeReview("accurate")}>
                  Accurate
                </button>
                <label htmlFor="corrected-decision">Correction decision</label>
                <select
                  id="corrected-decision"
                  value={correctedDecision}
                  onChange={(event) => { if (!saving.current) { setCorrectedDecision(event.target.value as Decision); setReviewStatus(""); } }}
                >
                  {correctionOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                <button type="button" onClick={() => storeReview("needs_correction")}>
                  Needs correction
                </button>
              </div>
              <p className={styles.reviewNote}>
                {reviewCurrent
                  ? "Reviews stay in this browser and are never submitted. Older history is copied once and kept as a backup. Refresh older tabs before reviewing."
                  : "Form changed. Run analysis before reviewing this request."}
              </p>
              <p className={styles.reviewStatus} role="status">{reviewStatus}</p>
            </fieldset>
          </section>
        </div>
      </section>

      <footer className={styles.disclosure}>
        <strong>Scope disclosure</strong>
        <p>{view.disclosure} No model training occurred.</p>
      </footer>
    </main>
  );
}
