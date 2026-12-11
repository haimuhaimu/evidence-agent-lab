import { isReviewRecord, saveReview, UnreadableReviewHistoryError } from "./feedback-store";
import type { ReviewRecord } from "./types";

const DATABASE = "evidence-agent-lab:review-history";
const STORE = "history";

export class ReviewStorageUnavailableError extends Error {
  constructor() {
    super("Review not saved: IndexedDB is unavailable. Allow browser storage and retry. Existing history has not been changed.");
    this.name = "ReviewStorageUnavailableError";
  }
}

export async function saveReviewTransaction(
  factory: IDBFactory | undefined,
  readLegacy: () => string | null,
  record: ReviewRecord,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if (!factory) throw new ReviewStorageUnavailableError();
  if (!isReviewRecord(record)) throw new Error("Invalid review; existing history has not been changed.");
  const submitted = { ...record };

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let db: IDBDatabase | undefined;
    let tx: IDBTransaction | undefined;
    let failure: unknown;

    function finish(error?: unknown) {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", cancel);
      db?.close();
      if (error !== undefined) reject(error);
      else resolve();
    }

    function abort(error: unknown) {
      failure = error;
      if (!tx) { finish(error); return; }
      // A normal return confirms cancellation, even if the abort notification
      // waits behind another transaction. If commit already won, abort throws;
      // only then must we await the actual complete/abort outcome.
      try { tx.abort(); finish(error); } catch { /* Wait for complete/abort. */ }
    }
    function cancel() { abort(signal.reason); }
    signal.addEventListener("abort", cancel, { once: true });

    let request: IDBOpenDBRequest;
    try { request = factory.open(DATABASE, 1); }
    catch (error) { finish(error); return; }

    request.onblocked = () => finish(new Error("Review storage is blocked. Close older tabs and retry; existing history has not been changed."));
    request.onerror = () => finish(request.error ?? new ReviewStorageUnavailableError());
    request.onupgradeneeded = () => {
      // An open request cannot be canceled. Guard its later events after timeout.
      if (settled || signal.aborted) { request.transaction?.abort(); return; }
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      if (settled || signal.aborted) { request.result.close(); return; }
      db = request.result;
      db.onversionchange = () => db?.close();
      try {
        tx = db.transaction(STORE, "readwrite");
        tx.oncomplete = () => finish();
        tx.onabort = () => finish(failure ?? tx?.error ?? new DOMException("Review save aborted.", "AbortError"));
        const store = tx.objectStore(STORE);

        function write(raw: string | null, importing: boolean) {
          try {
            signal.throwIfAborted();
            // Reuse the exact existing validation, ID replacement, sort and 50-record rules.
            saveReview({
              getItem: () => raw,
              setItem: (_key, next) => {
                if (importing) store.put(raw, "legacy-backup");
                store.put(next, "current");
              },
            }, submitted);
          } catch (error) { abort(error); }
        }

        // A cursor distinguishes a missing key from a present undefined value.
        const current = store.openCursor("current");
        current.onsuccess = () => {
          try {
            signal.throwIfAborted();
            if (current.result) {
              const raw: unknown = current.result.value;
              if (typeof raw !== "string") throw new UnreadableReviewHistoryError();
              write(raw, false);
            } else {
              const backup = store.openCursor("legacy-backup");
              backup.onsuccess = () => {
                try {
                  signal.throwIfAborted();
                  // An orphaned backup is not first use; preserve it for recovery.
                  if (backup.result) throw new UnreadableReviewHistoryError();
                  write(readLegacy(), true);
                } catch (error) { abort(error); }
              };
            }
          } catch (error) { abort(error); }
        };
      } catch (error) { abort(error); }
    };
  });
}
