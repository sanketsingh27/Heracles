import { useEffect, useRef, useState } from 'react';
import { FIT_BATCH_SIZE, fitRun, type FitResult } from '../shared/job-fit';
import { readJson } from './api';

const endpoint = '/api/job-fit';
const fitPriority = { strong: 0, possible: 1, skip: 3 } satisfies Record<FitResult['decision'], number>;
export const fitLabels = { strong: 'Strong fit', possible: 'Possible fit', skip: 'Skip' } satisfies Record<FitResult['decision'], string>;

type FitStatus = { kind: 'idle' | 'queued' | 'running' } | { kind: 'failed'; error: string };

export function fitOrder<T extends { id: string; status: 'active' | 'closed' }>(rows: T[], ranked: ReadonlyMap<string, FitResult>) {
  if (ranked.size === 0) return rows;
  function priority(row: T) {
    if (row.status === 'closed') return 4;
    const fit = ranked.get(row.id);
    return fit ? fitPriority[fit.decision] : 2;
  }
  return [...rows].sort((a, b) => priority(a) - priority(b));
}

export function useJobFit() {
  const [resume, setResume] = useState('');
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

  function changeResume(value: string) {
    reset();
    setResume(value);
  }

  async function rank(listingIds: string[]) {
    if (request.current || !resume.trim() || !listingIds.length) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setStatus({ kind: 'queued' });
    try {
      let run = await readJson(endpoint, fitRun, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ resume, listingIds: listingIds.slice(0, FIT_BATCH_SIZE) }),
      });
      while (!signal.aborted && (run.status === 'queued' || run.status === 'running')) {
        const kind = run.status;
        setStatus(current => current.kind === kind ? current : { kind });
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, 2000);
        await promise;
        if (signal.aborted) return;
        run = await readJson(`${endpoint}/${run.id}`, fitRun, { signal });
      }
      if (signal.aborted) return;
      if (run.status === 'failed') {
        setStatus({ kind: 'failed', error: run.error });
      } else if (run.status === 'completed') {
        const { results } = run;
        setRanked(current => {
          const next = new Map(current);
          for (const result of results) next.set(result.listingId, result);
          return next;
        });
        setStatus({ kind: 'idle' });
      }
    } catch (error) {
      if (!signal.aborted) setStatus({ kind: 'failed', error: error instanceof Error ? error.message : 'Could not rank these jobs. Try again.' });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  return { resume, ranked, status, reset, changeResume, rank };
}
