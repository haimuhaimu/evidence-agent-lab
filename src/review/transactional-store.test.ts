import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory, IDBObjectStore, IDBDatabase } from "fake-indexeddb";
import { runEvidenceAgent } from "../agent/run-agent";
import { createReview } from "./feedback-store";
import { saveReviewTransaction } from "./transactional-store";

const name = "evidence-agent-lab:review-history";
const storeName = "history";
function review(entityId = "content_steady") {
  return createReview({ run: runEvidenceAgent({ entityId, query: "近 7 天正常吗" }), verdict: "accurate", note: "Synthetic transaction review.", groupFeedback: "unreviewed", createdAt: "2026-12-07T09:00:00.000Z" });
}
function open(factory: IDBFactory): Promise<globalThis.IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}
async function inspect(factory: IDBFactory) {
  const db = await open(factory);
  return new Promise<{ current: unknown; backup: unknown }>((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const current = tx.objectStore(storeName).get("current");
    const backup = tx.objectStore(storeName).get("legacy-backup");
    tx.oncomplete = () => { db.close(); resolve({ current: current.result, backup: backup.result }); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
async function seed(factory: IDBFactory, value: unknown, key = "current") {
  const db = await open(factory);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
const signal = () => new AbortController().signal;
function recordsFrom(value: unknown) {
  assert.equal(typeof value, "string", "a completed save must persist the review array");
  return JSON.parse(value as string);
}

test("simultaneous first saves retain both reviews and import unchanged legacy history once", async () => {
  const factory = new IDBFactory();
  const old = review("content_feed_drop");
  const raw = JSON.stringify([old], null, 2);
  let reads = 0;
  const legacy = () => { reads++; return raw; };
  await Promise.all([
    saveReviewTransaction(factory, legacy, review(), signal()),
    saveReviewTransaction(factory, legacy, review("content_scale"), signal()),
  ]);
  const saved = await inspect(factory);
  const records = recordsFrom(saved.current);
  assert.deepEqual(records.map((r: { entityId: string }) => r.entityId).sort(), ["content_feed_drop", "content_scale", "content_steady"]);
  assert.deepEqual(records.find((r: { id: string }) => r.id === old.id), old);
  assert.equal(saved.backup, raw);
  assert.equal(reads, 1);
  await saveReviewTransaction(factory, () => { throw Error("Legacy must not be reread"); }, review(), signal());
  assert.equal((await inspect(factory)).backup, raw);
});

test("duplicate replacement and concurrent newest-fifty retention use committed history", async () => {
  const factory = new IDBFactory();
  const base = review();
  await Promise.all(Array.from({ length: 55 }, (_, i) => saveReviewTransaction(factory, () => null, {
    ...base, id: `synthetic-${String(i).padStart(2, "0")}`,
  }, signal())));
  let records = recordsFrom((await inspect(factory)).current);
  assert.equal(records.length, 50);
  assert.equal(records[0].id, "synthetic-54");
  assert.equal(records[49].id, "synthetic-05");
  await saveReviewTransaction(factory, () => null, { ...base, id: "synthetic-54", note: "Synthetic replacement." }, signal());
  records = recordsFrom((await inspect(factory)).current);
  assert.equal(records.length, 50);
  assert.equal(records[0].note, "Synthetic replacement.");
});

test("unreadable legacy refuses migration and a repaired source can be retried", async () => {
  const factory = new IDBFactory();
  await assert.rejects(saveReviewTransaction(factory, () => "broken synthetic history", review(), signal()), /existing review history/i);
  assert.deepEqual(await inspect(factory), { current: undefined, backup: undefined });
  await saveReviewTransaction(factory, () => "[]", review(), signal());
  assert.equal((await inspect(factory)).backup, "[]");
});

test("present malformed transaction history never falls back to legacy, even for undefined", async () => {
  for (const value of ["broken synthetic history", null, undefined, "{}", '[{"id":"bad"}]']) {
    const factory = new IDBFactory();
    await seed(factory, value);
    await assert.rejects(saveReviewTransaction(factory, () => "[]", review(), signal()), /existing review history/i);
    assert.deepEqual((await inspect(factory)).current, value);
  }
});

test("an orphaned import backup is preserved instead of silently importing over it", async () => {
  const factory = new IDBFactory();
  await seed(factory, "original synthetic backup", "legacy-backup");
  await assert.rejects(saveReviewTransaction(factory, () => "[]", review(), signal()), /existing review history/i);
  assert.deepEqual(await inspect(factory), { current: undefined, backup: "original synthetic backup" });
});

test("a put failure rolls back the import and permits retry", async (t) => {
  const factory = new IDBFactory();
  const put = IDBObjectStore.prototype.put;
  const mock = t.mock.method(IDBObjectStore.prototype, "put", function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    if (key === "current") throw new DOMException("Synthetic quota failure", "QuotaExceededError");
    return put.call(this, value, key);
  });
  await assert.rejects(saveReviewTransaction(factory, () => "[]", review(), signal()), /quota/i);
  mock.mock.restore();
  assert.deepEqual(await inspect(factory), { current: undefined, backup: undefined });
  await saveReviewTransaction(factory, () => "[]", review(), signal());
  assert.equal(recordsFrom((await inspect(factory)).current).length, 1);
});

test("cancellation after a successful put still rolls back before reporting failure", async (t) => {
  const factory = new IDBFactory();
  const controller = new AbortController();
  const put = IDBObjectStore.prototype.put;
  const mock = t.mock.method(IDBObjectStore.prototype, "put", function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    const request = put.call(this, value, key);
    if (key === "current") request.addEventListener("success", () => controller.abort());
    return request;
  });
  await assert.rejects(saveReviewTransaction(factory, () => "[]", review(), controller.signal), { name: "AbortError" });
  mock.mock.restore();
  assert.deepEqual(await inspect(factory), { current: undefined, backup: undefined });
  await saveReviewTransaction(factory, () => "[]", review(), signal());
  assert.equal(recordsFrom((await inspect(factory)).current).length, 1);
});

test("a commit that wins cancellation is reported as saved, not a false failure", async (t) => {
  const factory = new IDBFactory();
  const controller = new AbortController();
  const transaction = IDBDatabase.prototype.transaction;
  const mock = t.mock.method(IDBDatabase.prototype, "transaction", function (this: IDBDatabase, ...args: Parameters<IDBDatabase["transaction"]>) {
    const tx = transaction.apply(this, args);
    if (args[1] === "readwrite") tx.addEventListener("complete", () => controller.abort());
    return tx;
  });
  await saveReviewTransaction(factory, () => null, review(), controller.signal);
  mock.mock.restore();
  assert.equal(recordsFrom((await inspect(factory)).current).length, 1);
});

test("successful cancellation settles before a delayed abort notification and permits retry", async (t) => {
  const factory = new IDBFactory();
  const old = review("content_feed_drop");
  await saveReviewTransaction(factory, () => JSON.stringify([old], null, 2), old, signal());
  const before = await inspect(factory);
  const controller = new AbortController();
  let observeAbort!: () => void;
  const aborted = new Promise<void>(resolve => { observeAbort = resolve; });
  let deliverAbort = () => {};
  const transaction = IDBDatabase.prototype.transaction;
  const txMock = t.mock.method(IDBDatabase.prototype, "transaction", function (this: IDBDatabase, ...args: Parameters<IDBDatabase["transaction"]>) {
    const tx = transaction.apply(this, args);
    if (args[1] === "readwrite") {
      let handler: IDBTransaction["onabort"] = null;
      // Keep the real rollback, but withhold its later notification as seen in browsers.
      Object.defineProperty(tx, "onabort", { get: () => null, set: (next) => { handler = next; } });
      tx.addEventListener("abort", (event) => {
        deliverAbort = () => handler?.call(tx, event);
        observeAbort();
      });
    }
    return tx;
  });
  const put = IDBObjectStore.prototype.put;
  const putMock = t.mock.method(IDBObjectStore.prototype, "put", function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    const request = put.call(this, value, key);
    if (key === "current") request.addEventListener("success", () => controller.abort());
    return request;
  });
  let outcome: unknown = "pending";
  const saving = saveReviewTransaction(factory, () => null, review(), controller.signal)
    .then(() => { outcome = "saved"; }, error => { outcome = error; });
  try {
    await aborted;
    assert.notEqual(outcome, "pending", "a confirmed cancellation must not keep the UI waiting for its notification");
    assert.equal((outcome as DOMException).name, "AbortError");
  } finally {
    deliverAbort();
    await saving;
    txMock.mock.restore();
    putMock.mock.restore();
  }
  assert.deepEqual(await inspect(factory), before);
  await saveReviewTransaction(factory, () => { throw Error("Do not reread legacy history"); }, review(), signal());
  const retried = await inspect(factory);
  assert.equal(recordsFrom(retried.current).length, 2);
  assert.equal(retried.backup, before.backup);
});

test("a canceled queued open never writes after another connection releases it", async () => {
  const factory = new IDBFactory();
  const blocker = await open(factory);
  const deleting = factory.deleteDatabase(name);
  const blocked = new Promise<void>((resolve) => { deleting.onblocked = () => resolve(); });
  const deleted = new Promise<void>((resolve) => { deleting.onsuccess = () => resolve(); });
  await blocked;
  const controller = new AbortController();
  const pending = saveReviewTransaction(factory, () => "[]", review(), controller.signal);
  controller.abort();
  try {
    await assert.rejects(pending, { name: "AbortError" });
  } finally {
    blocker.close();
    await deleted;
  }
  assert.deepEqual(await inspect(factory), { current: undefined, backup: undefined });
  await saveReviewTransaction(factory, () => null, review(), signal());
  assert.equal(recordsFrom((await inspect(factory)).current).length, 1);
});

test("unavailable storage, pre-cancel and invalid review never mutate history", async () => {
  const factory = new IDBFactory();
  await assert.rejects(saveReviewTransaction(undefined, () => null, review(), signal()), /IndexedDB/i);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(saveReviewTransaction(factory, () => null, review(), controller.signal), { name: "AbortError" });
  await assert.rejects(saveReviewTransaction(factory, () => null, { ...review(), verdict: "invalid" } as never, signal()), /review/i);
  assert.deepEqual(await inspect(factory), { current: undefined, backup: undefined });
});
