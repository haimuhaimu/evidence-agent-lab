import assert from "node:assert/strict";
import test from "node:test";
import { runEvidenceAgent } from "../agent/run-agent";
import type { AgentRun } from "../core/types";
import {
  buildRunId,
  createReview,
  parseReviewRecords,
  saveReview,
  type StorageLike,
} from "./feedback-store";

class MemoryStorage implements StorageLike {
  private readonly values = new Map<string, string>();

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }

  firstValue() {
    return this.values.values().next().value ?? "[]";
  }
}

const CLICK_DROP_RUN = runEvidenceAgent({
  entityId: "content_click_drop",
  query: "diagnose the last 7 days",
});

function reviewInput(run: AgentRun = CLICK_DROP_RUN) {
  return {
    run,
    verdict: "needs_correction" as const,
    correctedDecision: "expected" as const,
    note: "The synthetic evidence does not support intervention.",
    groupFeedback: "same_issue" as const,
    createdAt: "2026-08-29T09:00:00.000Z",
  };
}

test("rejects corrupt or semantically empty review records", () => {
  assert.deepEqual(parseReviewRecords("not-json"), []);
  assert.deepEqual(parseReviewRecords(JSON.stringify([{ id: "x" }])), []);
  assert.deepEqual(parseReviewRecords(JSON.stringify([{
    id: "x",
    runId: "run-1",
    entityId: "content_click_drop",
    originalDecision: "intervene",
    verdict: "needs_correction",
    correctedDecision: "expected",
    note: " ",
    fingerprint: "intervene:primary-signal",
    groupFeedback: "same_issue",
    createdAt: "2026-08-29T09:00:00.000Z",
  }])), []);
});

test("a correction requires a different target decision", () => {
  assert.throws(() => createReview({
    ...reviewInput(),
    correctedDecision: "intervene",
  }));
});

test("rejects invalid runtime review choices and round-trips valid records", () => {
  const invalidVerdict = {
    ...reviewInput(),
    verdict: "model_generated_verdict",
  };
  const invalidGroupFeedback = {
    ...reviewInput(),
    groupFeedback: "automatically_confirmed",
  };
  const validRecord = createReview(reviewInput());

  assert.throws(() => createReview(invalidVerdict as never));
  assert.throws(() => createReview(invalidGroupFeedback as never));
  assert.deepEqual(parseReviewRecords(JSON.stringify([validRecord])), [validRecord]);
});

test("builds a run id from the reviewed run's request and decision", () => {
  assert.equal(buildRunId(CLICK_DROP_RUN), "content_click_drop:7:diagnose:intervene");
});

test("creates a stable replacement id without changing the reviewed run", () => {
  const before = structuredClone(CLICK_DROP_RUN);
  const record = createReview(reviewInput());

  assert.deepEqual(CLICK_DROP_RUN, before);
  assert.deepEqual(record, {
    id: "content_click_drop:7:diagnose:intervene:needs_correction:expected",
    runId: "content_click_drop:7:diagnose:intervene",
    entityId: "content_click_drop",
    originalDecision: "intervene",
    verdict: "needs_correction",
    correctedDecision: "expected",
    note: "The synthetic evidence does not support intervention.",
    fingerprint: "intervene:primary-signal",
    groupFeedback: "same_issue",
    createdAt: "2026-08-29T09:00:00.000Z",
  });
});

test("replaces duplicate ids and retains the newest fifty local records", () => {
  const storage = new MemoryStorage();
  const base = createReview(reviewInput());

  for (let index = 0; index <= 50; index += 1) {
    saveReview(storage, {
      ...base,
      id: `review-${index}`,
      createdAt: `2026-08-${String(index + 1).padStart(2, "0")}T09:00:00.000Z`,
    });
  }
  saveReview(storage, {
    ...base,
    id: "review-50",
    note: "The most recent review replaces its prior version.",
    createdAt: "2026-10-01T09:00:00.000Z",
  });

  const records = parseReviewRecords(storage.firstValue());
  assert.equal(records.length, 50);
  assert.equal(records.some((record) => record.id === "review-0"), false);
  assert.deepEqual(records.find((record) => record.id === "review-50"), {
    ...base,
    id: "review-50",
    note: "The most recent review replaces its prior version.",
    createdAt: "2026-10-01T09:00:00.000Z",
  });
});

test("refuses to overwrite unreadable history, including a mixed valid and invalid array", () => {
  const record = createReview(reviewInput());
  const oldRecord = { ...record, id: "synthetic-existing-review" };
  const invalidHistories = [
    "",
    "not-json",
    "null",
    "{}",
    JSON.stringify([oldRecord, { id: "synthetic-broken-row" }]),
  ];

  for (const raw of invalidHistories) {
    const storage = new MemoryStorage();
    storage.setItem("evidence-agent-lab:reviews", raw);
    assert.throws(() => saveReview(storage, record), /existing review history/i);
    assert.equal(storage.getItem("evidence-agent-lab:reviews"), raw);
  }
});

test("first use and a valid empty history can save without a repair step", () => {
  const record = createReview(reviewInput());
  for (const raw of [null, "[]"]) {
    const storage = new MemoryStorage();
    if (raw !== null) storage.setItem("evidence-agent-lab:reviews", raw);
    saveReview(storage, record);
    assert.deepEqual(parseReviewRecords(storage.firstValue()), [record]);
  }
});

test("a failed storage write preserves history and the same review can be retried", () => {
  const storage = new MemoryStorage();
  const record = createReview(reviewInput());
  const oldRecord = { ...record, id: "synthetic-existing-review" };
  saveReview(storage, oldRecord);
  const before = storage.firstValue();
  const failingStorage: StorageLike = {
    getItem: (key) => storage.getItem(key),
    setItem: () => { throw new Error("Synthetic storage quota failure"); },
  };

  assert.throws(() => saveReview(failingStorage, record), /quota failure/);
  assert.equal(storage.firstValue(), before);
  saveReview(storage, record);
  assert.equal(parseReviewRecords(storage.firstValue()).length, 2);
  assert.ok(parseReviewRecords(storage.firstValue()).some((item) => item.id === oldRecord.id));
});

test("different clarification requests retain separate reviews and preserve legacy records", () => {
  const storage = new MemoryStorage();
  const queries = [
    "近 7 天和近 30 天正常吗",
    "近 7 天和近 0 天正常吗",
    "近 7 天和近 0 天正常吗？",
  ];
  const records = queries.map((query) => createReview({
    ...reviewInput(runEvidenceAgent({ entityId: "content_steady", query })),
    verdict: "accurate",
    correctedDecision: undefined,
  }));
  const legacyRecord = {
    ...records[0],
    id: "content_steady:7:diagnose:insufficient_evidence:accurate:",
    runId: "content_steady:7:diagnose:insufficient_evidence",
  };
  saveReview(storage, legacyRecord);
  for (const record of records) saveReview(storage, record);

  assert.equal(new Set(records.map((record) => record.id)).size, 3);
  assert.equal(parseReviewRecords(storage.firstValue()).length, 4);
  assert.deepEqual(parseReviewRecords(storage.firstValue()).find((item) => item.id === legacyRecord.id), legacyRecord);

  const retry = createReview({
    ...reviewInput(runEvidenceAgent({ entityId: "content_steady", query: `  ${queries[0]}  ` })),
    verdict: "accurate",
    correctedDecision: undefined,
    note: "Retried the same synthetic clarification review.",
  });
  assert.equal(retry.id, records[0].id);
  saveReview(storage, retry);
  assert.equal(parseReviewRecords(storage.firstValue()).length, 4);
  assert.equal(parseReviewRecords(storage.firstValue()).find((item) => item.id === retry.id)?.note, retry.note);
});
