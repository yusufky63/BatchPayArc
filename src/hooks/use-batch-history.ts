"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  BATCH_HISTORY_STORAGE_KEY,
  BatchHistoryError,
  acquireBatchRunLease,
  clearBatchHistory,
  loadBatchHistory,
  parseBatchHistory,
  releaseBatchRunLease,
  renewBatchRunLease,
  saveBatchHistory,
  serializeBatchHistory,
} from "@/lib/batch-history";
import { selectActiveChunk, type BatchJobRun } from "@/lib/batch-job";

function historyErrorMessage(error: unknown) {
  if (error instanceof BatchHistoryError) return error.message;
  return "Local transaction history could not be updated.";
}

function createOwnerId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function useBatchHistory() {
  const [runs, setRuns] = useState<BatchJobRun[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string>();
  const runsRef = useRef<BatchJobRun[]>([]);
  const ownerIdRef = useRef<string | null>(null);
  const blockedRef = useRef(false);

  const applyRuns = useCallback((nextRuns: BatchJobRun[]) => {
    runsRef.current = nextRuns;
    setRuns(nextRuns);
  }, []);

  const refresh = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      const loaded = loadBatchHistory(window.localStorage);
      blockedRef.current = false;
      applyRuns(loaded);
      setError(undefined);
    } catch (loadError) {
      blockedRef.current = true;
      applyRuns([]);
      setError(historyErrorMessage(loadError));
    } finally {
      setReady(true);
    }
  }, [applyRuns]);

  useEffect(() => {
    ownerIdRef.current = createOwnerId();
    const initialRefresh = window.setTimeout(refresh, 0);

    function handleStorage(event: StorageEvent) {
      if (event.storageArea !== window.localStorage) return;
      if (event.key !== BATCH_HISTORY_STORAGE_KEY) return;
      try {
        const nextRuns = event.newValue
          ? parseBatchHistory(event.newValue)
          : [];
        blockedRef.current = false;
        applyRuns(nextRuns);
        setError(undefined);
      } catch (storageError) {
        blockedRef.current = true;
        setError(historyErrorMessage(storageError));
      }
    }

    window.addEventListener("storage", handleStorage);
    return () => {
      window.clearTimeout(initialRefresh);
      window.removeEventListener("storage", handleStorage);
    };
  }, [applyRuns, refresh]);

  const commit = useCallback((nextRuns: readonly BatchJobRun[]) => {
    if (typeof window === "undefined" || !ready) {
      throw new BatchHistoryError(
        "unavailable",
        "Local history is not ready yet.",
      );
    }
    if (blockedRef.current) {
      throw new BatchHistoryError(
        "corrupt",
        "Resolve or clear the unreadable local history before starting a run.",
      );
    }
    try {
      const saved = saveBatchHistory(window.localStorage, nextRuns);
      applyRuns(saved);
      setError(undefined);
      return saved;
    } catch (saveError) {
      setError(historyErrorMessage(saveError));
      throw saveError;
    }
  }, [applyRuns, ready]);

  const upsertRun = useCallback((run: BatchJobRun) => {
    const existing = runsRef.current.find((item) => item.id === run.id);
    if (existing && run.revision < existing.revision) {
      throw new BatchHistoryError(
        "corrupt",
        "A stale run checkpoint cannot replace a newer local revision.",
      );
    }
    const nextRuns = existing
      ? runsRef.current.map((item) => (item.id === run.id ? run : item))
      : [run, ...runsRef.current];
    commit(nextRuns);
  }, [commit]);

  const removeRun = useCallback((runId: string) => {
    const run = runsRef.current.find((item) => item.id === runId);
    if (run && selectActiveChunk(run)) {
      throw new BatchHistoryError(
        "corrupt",
        "Unfinished runs cannot be removed from local history.",
      );
    }
    commit(runsRef.current.filter((item) => item.id !== runId));
  }, [commit]);

  const clearSettledHistory = useCallback(() => {
    if (typeof window === "undefined") return;
    if (blockedRef.current) {
      clearBatchHistory(window.localStorage);
      blockedRef.current = false;
      applyRuns([]);
      setError(undefined);
      return;
    }
    const unfinished = runsRef.current.filter((run) => selectActiveChunk(run));
    if (unfinished.length === 0) {
      clearBatchHistory(window.localStorage);
      applyRuns([]);
      setError(undefined);
    } else {
      commit(unfinished);
    }
  }, [applyRuns, commit]);

  const exportHistory = useCallback(() =>
    serializeBatchHistory(runsRef.current), []);

  const acquireLease = useCallback((runId: string) => {
    if (typeof window === "undefined" || !ownerIdRef.current) return false;
    return acquireBatchRunLease(
      window.localStorage,
      runId,
      ownerIdRef.current,
    );
  }, []);

  const renewLease = useCallback((runId: string) => {
    if (typeof window === "undefined" || !ownerIdRef.current) return false;
    return renewBatchRunLease(
      window.localStorage,
      runId,
      ownerIdRef.current,
    );
  }, []);

  const releaseLease = useCallback((runId: string) => {
    if (typeof window === "undefined" || !ownerIdRef.current) return;
    releaseBatchRunLease(
      window.localStorage,
      runId,
      ownerIdRef.current,
    );
  }, []);

  return {
    runs,
    runsRef,
    ready,
    error,
    upsertRun,
    removeRun,
    clearSettledHistory,
    exportHistory,
    acquireLease,
    renewLease,
    releaseLease,
    refresh,
  };
}
