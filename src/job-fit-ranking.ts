import { useEffect, useRef, useState } from 'react';
import { FIT_BATCH_SIZE, fitResponse, type FitResult } from '../shared/job-fit';
import { readJson } from './api';

const endpoint = '/api/job-fit';
const fitPriority = { strong: 0, possible: 1, skip: 3 } satisfies Record<FitResult['decision'], number>;
export const fitLabels = { strong: 'Strong fit', possible: 'Possible fit', skip: 'Skip' } satisfies Record<FitResult['decision'], string>;

type FitStatus = { kind: 'idle' | 'running' } | { kind: 'failed'; error: string };

export function fitOrder<T extends { id: string; status: 'active' | 'closed' }>(rows: T[], ranked: ReadonlyMap<string, FitResult>) {
  if (ranked.size === 0) return rows;
  function priority(row: T) {
    if (row.status === 'closed') return 4;
    const fit = ranked.get(row.id);
    return fit ? fitPriority[fit.decision] : 2;
  }
  return [...rows].sort((a, b) => priority(a) - priority(b));
}

export function useJobFit(resumeId: string | null, listingIds: string[]) {
  const [ranked, setRanked] = useState(() => new Map<string, FitResult>());
  const [status, setStatus] = useState<FitStatus>({ kind: 'idle' });
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function reset() {
    request.current?.abort();
    request.current = null;
    setRanked(current => current.size ? new Map() : current);
    setStatus({ kind: 'idle' });
  }

  useEffect(() => {
    if (!resumeId || request.current || status.kind !== 'idle') return;
    const batch: string[] = [];
    for (const id of listingIds) {
      if (!ranked.has(id)) batch.push(id);
      if (batch.length === FIT_BATCH_SIZE) break;
    }
    if (!batch.length) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setStatus({ kind: 'running' });
    void (async () => {
      try {
        const { results } = await readJson(endpoint, fitResponse, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
          body: JSON.stringify({ resumeId, listingIds: batch }),
        });
        if (signal.aborted) return;
        setRanked(current => {
          const next = new Map(current);
          for (const result of results) next.set(result.listingId, result);
          return next;
        });
        request.current = null;
        setStatus({ kind: 'idle' });
      } catch (error) {
        if (!signal.aborted) {
          request.current = null;
          setStatus({ kind: 'failed', error: error instanceof Error ? error.message : 'Could not rank these jobs. Try again.' });
        }
      }
    })();
  }, [resumeId, listingIds, ranked, status.kind]);

  return { ranked, status, reset, retry: () => setStatus({ kind: 'idle' }) };
}
