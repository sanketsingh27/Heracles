import { RiArrowRightSLine, RiDownloadCloud2Line, RiExternalLinkLine, RiCloudLine, RiFileList2Line, RiSearchLine, RiStackLine, RiUpload2Line } from '@remixicon/react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from '@/components/base/table/table';
import { caseList, importReceipt, maxImportBytes, type CaseSummary } from '../shared/cases';
import { fundingSyncReceipt } from '../shared/workspace';
import { readJson } from './api';
import { CaseTools } from './case-tools';

const dateFormat = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const moneyFormat = new Intl.NumberFormat('en-US', { currency: 'USD', style: 'currency', maximumFractionDigits: 0 });
const labels = { needs_research: 'Needs research', skipped: 'Skipped' } satisfies Record<CaseSummary['status'], string>;

type Queue = { state: 'loading' } | { state: 'ready'; cases: CaseSummary[] } | { state: 'error'; message: string };
type ImportState = { state: 'idle' } | { state: 'busy'; source: 'mindcase' | 'file' } | { state: 'ok' | 'error'; message: string };

function formatMonth(value: string) {
  return dateFormat.format(new Date(`${value}-01T00:00:00Z`));
}

function companyLink(website: string | null) {
  if (!website) return null;
  const url = URL.parse(website);
  return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url.href : null;
}

function CaseDetails({ item }: { item: CaseSummary | undefined }) {
  if (!item) return <p className="muted detail-empty">Select a company to see its latest funding round and source details.</p>;
  const link = companyLink(item.website);
  return (
    <>
      <h3>{item.name}</h3>
      <span className="case-state">{labels[item.status]}</span>
      <dl className="case-facts">
        <div><dt>Sector</dt><dd>{item.sector ?? 'Not listed'}</dd></div>
        <div><dt>Latest round</dt><dd>{item.stage}, {formatMonth(item.roundMonth)}</dd></div>
        <div><dt>Round amount</dt><dd>{item.amountUsd === null ? 'Undisclosed' : moneyFormat.format(item.amountUsd)}</dd></div>
        <div><dt>Source</dt><dd>Mindcase funding data</dd></div>
      </dl>
      {link && <a className="company-site" href={link} target="_blank" rel="noreferrer">Company website <RiExternalLinkLine size={16} aria-hidden="true" /></a>}
      {item.status !== 'skipped' && <CaseTools key={item.companyId} companyId={item.companyId} />}
    </>
  );
}

export function Dashboard() {
  const [queue, setQueue] = useState<Queue>({ state: 'loading' });
  const [importState, setImportState] = useState<ImportState>({ state: 'idle' });
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<string | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const detailsPanel = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    readJson('/api/cases', caseList, { signal: controller.signal })
      .then(cases => setQueue({ state: 'ready', cases }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setQueue({ state: 'error', message: error instanceof Error ? error.message : 'The queue is unavailable.' });
        }
      });
    return () => controller.abort();
  }, [loadKey]);

  async function syncFunding() {
    setImportState({ state: 'busy', source: 'mindcase' });
    try {
      const result = await readJson('/api/funding/sync', fundingSyncReceipt, { method: 'POST' });
      setQuery('');
      const cases = `${result.casesAdded} new ${result.casesAdded === 1 ? 'case' : 'cases'}`;
      setImportState({ state: 'ok', message: result.roundsRead === 0
        ? 'Mindcase found no funding rounds in the current window.'
        : `${result.roundsRead} ${result.roundsRead === 1 ? 'round' : 'rounds'} checked. ${cases}.` });
      setLoadKey(key => key + 1);
    } catch (error) {
      setImportState({ state: 'error', message: error instanceof Error ? error.message : 'The Mindcase fetch failed.' });
    }
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.item(0);
    event.currentTarget.value = '';
    if (!file) return;
    if (file.size > maxImportBytes) {
      setImportState({ state: 'error', message: 'Choose a JSON file under 256 KB.' });
      return;
    }
    setImportState({ state: 'busy', source: 'file' });
    try {
      const result = await readJson('/api/funding/import', importReceipt, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: file,
      });
      setQuery('');
      setImportState({ state: 'ok', message: `${result.roundsRead} ${result.roundsRead === 1 ? 'round' : 'rounds'} imported. ${result.casesAdded} new ${result.casesAdded === 1 ? 'case' : 'cases'}.` });
      setLoadKey(key => key + 1);
    } catch (error) {
      setImportState({ state: 'error', message: error instanceof Error ? error.message : 'The import failed.' });
    }
  }

  const filter = query.trim().toLowerCase();
  const cases = queue.state === 'ready' ? queue.cases : [];
  const visible = filter ? cases.filter(item => [item.name, item.sector, item.stage].some(value => value?.toLowerCase().includes(filter))) : cases;
  const selected = visible.find(item => item.companyId === selection);
  const importing = importState.state === 'busy';

  return (
    <div className="workbench">
      <aside className="rail" aria-label="Workspace">
        <a className="brand" href="/" aria-label="Heracles home"><span className="brand-icon"><RiStackLine size={21} aria-hidden="true" /></span>Heracles</a>
        <nav aria-label="Main navigation"><a href="#queue" aria-current="page"><RiFileList2Line size={18} aria-hidden="true" /> Startup review</a></nav>
        <div className="local-mode"><RiCloudLine size={19} aria-hidden="true" /><div>Private workspace<small>Funding data from Mindcase</small></div></div>
      </aside>
      <main className="workspace" id="queue">
        <header className="workspace-title">
          <div><h1>Startup review</h1><p className="muted">Review recently funded companies before researching a role.</p></div>
          <Button className="import-button" leadingIcon={RiDownloadCloud2Line} disabled={importing || queue.state === 'loading'} onClick={() => void syncFunding()}>
            {importState.state === 'busy' && importState.source === 'mindcase' ? 'Fetching funding…' : 'Fetch from Mindcase'}
          </Button>
        </header>
        <details className="import-help">
          <summary>Import a funding file instead</summary>
          <p>Upload a JSON object with <code>companies</code> and <code>rounds</code> arrays from the Mindcase exports. Include the company for each round.</p>
          <dl><div><dt>Companies</dt><dd><code>companyId</code>, <code>company</code>; optional <code>sector</code> and <code>website</code>.</dd></div><div><dt>Rounds</dt><dd><code>roundId</code>, <code>companyId</code>, <code>date</code> (YYYY-MM), <code>stage</code>; optional <code>amountUsd</code>.</dd></div></dl>
          <p>Up to 250 rows per array and 256 KB per file.</p>
          <Button variant="secondary" leadingIcon={RiUpload2Line} disabled={importing || queue.state === 'loading'} onClick={() => fileInput.current?.click()}>
            {importState.state === 'busy' && importState.source === 'file' ? 'Importing…' : 'Choose JSON file'}
          </Button>
          <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={importFile} />
        </details>
        <p className={importState.state === 'ok' ? 'import-feedback ok' : undefined} role="status">
          {importState.state === 'busy' && importState.source === 'mindcase' ? 'Checking recent funding rounds. This can take up to two minutes.' : importState.state === 'ok' ? importState.message : ''}
        </p>
        <p className={importState.state === 'error' ? 'import-feedback error' : undefined} role="alert">{importState.state === 'error' ? importState.message : ''}</p>
        <div className="review-layout">
          <section className="queue-panel" aria-labelledby="funding-heading">
            <div className="queue-toolbar">
              <div className="queue-title"><h2 id="funding-heading">Funding queue</h2>{queue.state === 'ready' && <span className="case-count">{cases.length} {cases.length === 1 ? 'case' : 'cases'}</span>}</div>
              <label className="queue-search"><RiSearchLine size={17} aria-hidden="true" /><input type="search" aria-label="Filter funding cases" placeholder="Find a company…" value={query} onChange={event => setQuery(event.target.value)} disabled={!cases.length} /></label>
            </div>
            {queue.state === 'loading' && <p className="queue-message muted" role="status">Loading funding cases…</p>}
            {queue.state === 'error' && <div className="queue-message" role="alert"><h3>Could not load the queue</h3><p>{queue.message}</p><Button variant="secondary" onClick={() => { setQueue({ state: 'loading' }); setLoadKey(key => key + 1); }}>Retry</Button></div>}
            {queue.state === 'ready' && !visible.length && (
              <div className="queue-empty"><span className="empty-illustration"><RiFileList2Line size={28} aria-hidden="true" /></span><h3>{filter ? 'No matching companies' : 'Your queue is empty'}</h3><p className="muted">{filter ? 'Try a different company, stage, or sector.' : 'Fetch from Mindcase to add recently funded companies.'}</p></div>
            )}
            {visible.length > 0 && (
              <Table aria-label="Funding cases" size="sm" className="funding-table">
                <TableHeader><TableColumn isRowHeader>Company</TableColumn><TableColumn>Stage</TableColumn><TableColumn>Latest round</TableColumn></TableHeader>
                <TableBody items={visible}>{item => (
                  <TableRow id={item.companyId} data-current={item.companyId === selection ? '' : undefined}>
                    <TableCell>
                      <button className="case-button" type="button" aria-pressed={item.companyId === selection} aria-controls="case-details" onClick={() => {
                        setSelection(item.companyId);
                        if (window.matchMedia('(max-width: 1050px)').matches) detailsPanel.current?.focus();
                      }}>
                        <span>{item.name}<small>{item.sector ?? labels[item.status]}</small></span><RiArrowRightSLine size={17} aria-hidden="true" />
                      </button>
                    </TableCell>
                    <TableCell>{item.stage}</TableCell><TableCell>{formatMonth(item.roundMonth)}</TableCell>
                  </TableRow>
                )}</TableBody>
              </Table>
            )}
          </section>
          <section className="detail-panel" id="case-details" ref={detailsPanel} tabIndex={-1} aria-labelledby="detail-heading"><h2 id="detail-heading">Company details</h2><CaseDetails item={selected} /></section>
        </div>
      </main>
    </div>
  );
}
