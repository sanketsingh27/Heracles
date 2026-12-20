import { RiArrowRightSLine, RiBriefcaseLine, RiBuilding2Line, RiCloudLine, RiDownloadCloud2Line, RiExternalLinkLine, RiFileList2Line, RiFileCopyLine, RiMailSendLine, RiMenuFoldLine, RiMenuUnfoldLine, RiUpload2Line } from '@remixicon/react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Accordion, AccordionItem } from '@/components/base/accordion/accordion';
import { Chip } from '@/components/base/badges/chip';
import { Counter } from '@/components/base/badges/counter';
import { Button } from '@/components/base/buttons/button';
import { SearchField } from '@/components/base/search-field/search-field';
import { Select, SelectItem } from '@/components/base/select/select';
import { SpinnerGlyph } from '@/components/base/spinner/spinner';
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from '@/components/base/table/table';
import { caseList, importReceipt, maxImportBytes, type CaseSummary } from '../shared/cases';
import { fundingSyncReceipt } from '../shared/workspace';
import { readJson } from './api';
import { CaseTools } from './case-tools';
import { OutreachBoard } from './job-outreach';
import { JobsBoard } from './jobs-board';

const dateFormat = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const moneyFormat = new Intl.NumberFormat('en-US', { currency: 'USD', style: 'currency', maximumFractionDigits: 0 });
const labels = { needs_research: 'Needs research', skipped: 'Skipped' } satisfies Record<CaseSummary['status'], string>;
const fundingFilters = [
  { key: 'stage', label: 'Stage', all: 'All stages' },
  { key: 'sector', label: 'Sector', all: 'All sectors' },
  { key: 'roundMonth', label: 'Funding month', all: 'All months' },
] as const;
const emptyFilters = { stage: '', sector: '', roundMonth: '' };

type Queue = { state: 'loading' } | { state: 'ready'; cases: CaseSummary[]; refreshedCompanyIds: Set<string> } | { state: 'error'; message: string };
type ImportState = { state: 'idle' } | { state: 'busy'; source: 'mindcase' | 'file' } | { state: 'ok' | 'error'; message: string };

function readSection() {
  const hash = window.location.hash;
  if (hash === '#jobs') return { kind: 'jobs' } as const;
  if (hash === '#outreach' || hash.startsWith('#outreach/')) {
    let listingId: string | null;
    try {
      listingId = decodeURIComponent(hash.slice('#outreach/'.length)) || null;
    } catch {
      listingId = null;
    }
    return { kind: 'outreach', listingId } as const;
  }
  return { kind: 'queue' } as const;
}

function formatMonth(value: string) {
  return dateFormat.format(new Date(`${value}-01T00:00:00Z`));
}

function profileUrl(value: string | null, linkedin = false) {
  const input = value?.trim();
  if (!input || /^[\\/]/.test(input)) return null;
  const bareHost = !/^[a-z][a-z\d+.-]*:/i.test(input);
  const url = URL.parse(bareHost ? `https://${input}` : input);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  if (bareHost && !url.hostname.includes('.')) return null;
  if (linkedin && url.hostname !== 'linkedin.com' && !url.hostname.endsWith('.linkedin.com')) return null;
  return url.href;
}

function ProfileLink({ url, label }: { url: string; label: string }) {
  return <a className="profile-link" href={url} target="_blank" rel="noopener noreferrer">
    {label} <RiExternalLinkLine size={14} aria-hidden="true" />
  </a>;
}

function CompanyId({ id }: { id: string }) {
  const [message, setMessage] = useState('');

  async function copyId() {
    try {
      await navigator.clipboard.writeText(id);
      setMessage('Company ID copied.');
    } catch {
      setMessage('Could not copy the company ID automatically.');
    }
  }

  return <div className="company-id">
    <code>{id}</code>
    <Button variant="ghost" size="xs" iconOnly leadingIcon={RiFileCopyLine} aria-label="Copy company ID" title="Copy company ID" onClick={() => void copyId()} />
    <span className="text-caption-1-regular" role="status">{message}</span>
  </div>;
}

function CaseDetails({ item, refreshed }: { item: CaseSummary | undefined; refreshed: boolean }) {
  if (!item) return (
    <div className="detail-empty">
      <span className="empty-illustration"><RiBuilding2Line size={24} aria-hidden="true" /></span>
      <p className="text-body-regular muted">Select a company to see its profile and latest funding round.</p>
    </div>
  );
  const website = profileUrl(item.website);
  const linkedin = profileUrl(item.companyLinkedin, true);
  return (
    <>
      <div className="company-heading">
        <h3 className="text-title-2-semibold">{item.name}</h3>
        <Chip variant="caption" color={item.status === 'skipped' ? 'neutral' : 'blue'}>{labels[item.status]}</Chip>
      </div>
      <CompanyId key={item.companyId} id={item.companyId} />
      <p className={`company-description text-body-regular${item.description ? '' : ' muted'}`}>{item.description ?? 'No company description listed.'}</p>
      <dl className="case-facts text-body-2-regular">
        <div><dt>Sector</dt><dd>{item.sector ?? 'Not listed'}</dd></div>
        <div><dt>Website</dt><dd>{website ? <ProfileLink url={website} label="Company website" /> : 'Not listed'}</dd></div>
        <div><dt>LinkedIn</dt><dd>{linkedin ? <ProfileLink url={linkedin} label="Company LinkedIn" /> : 'Not listed'}</dd></div>
        <div><dt>Latest round</dt><dd>{item.stage}, {formatMonth(item.roundMonth)}</dd></div>
        <div><dt>Round amount</dt><dd>{item.amountUsd === null ? 'Undisclosed' : moneyFormat.format(item.amountUsd)}</dd></div>
        <div><dt>Data source</dt><dd>{refreshed ? 'Refreshed from Mindcase and saved to the database' : 'Loaded from the database'}</dd></div>
      </dl>
      <section className="company-founders text-body-2-regular" aria-labelledby="founders-heading">
        <h3 id="founders-heading" className="text-headline-medium">Founders</h3>
        {item.founders.length ? <ul>{item.founders.map(founder => {
          const profile = profileUrl(founder.linkedin, true);
          return <li key={founder.name}>{profile ? <ProfileLink url={profile} label={`${founder.name} on LinkedIn`} /> : <>{founder.name} <span className="muted">· LinkedIn not listed</span></>}</li>;
        })}</ul> : <p className="muted">No founders listed.</p>}
      </section>
      {item.status !== 'skipped' && <CaseTools key={item.companyId} companyId={item.companyId} />}
    </>
  );
}

export function Dashboard() {
  const [section, setSection] = useState(readSection);
  const [queue, setQueue] = useState<Queue>({ state: 'loading' });
  const [importState, setImportState] = useState<ImportState>({ state: 'idle' });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [filters, setFilters] = useState(emptyFilters);
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<string | null>(null);
  const [queueRefresh, setQueueRefresh] = useState<{ refreshedCompanyIds: string[] }>({ refreshedCompanyIds: [] });
  const fileInput = useRef<HTMLInputElement>(null);
  const searchField = useRef<HTMLDivElement>(null);
  const detailsPanel = useRef<HTMLElement>(null);

  useEffect(() => {
    const updateSection = () => setSection(readSection());
    window.addEventListener('hashchange', updateSection);
    return () => window.removeEventListener('hashchange', updateSection);
  }, []);

  useEffect(() => {
    const title = section.kind === 'jobs' ? 'Jobs' : section.kind === 'outreach' ? 'Outreach' : 'Startup review';
    document.title = `Heracles — ${title}`;
  }, [section.kind]);

  useEffect(() => {
    const controller = new AbortController();
    readJson('/api/cases', caseList, { signal: controller.signal })
      .then(cases => setQueue({ state: 'ready', cases, refreshedCompanyIds: new Set(queueRefresh.refreshedCompanyIds) }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setQueue({ state: 'error', message: error instanceof Error ? error.message : 'The queue is unavailable.' });
        }
      });
    return () => controller.abort();
  }, [queueRefresh]);

  async function syncFunding() {
    setImportState({ state: 'busy', source: 'mindcase' });
    try {
      const result = await readJson('/api/funding/sync', fundingSyncReceipt, { method: 'POST' });
      setQuery('');
      const cases = `${result.casesAdded} new ${result.casesAdded === 1 ? 'case' : 'cases'}`;
      const refreshed = result.refreshedCompanyIds.length;
      setImportState({ state: 'ok', message: result.roundsRead === 0
        ? 'Mindcase found no funding rounds in the current window.'
        : `${result.roundsRead} ${result.roundsRead === 1 ? 'round' : 'rounds'} checked. ${refreshed} ${refreshed === 1 ? 'company' : 'companies'} refreshed, ${cases}.` });
      setQueueRefresh({ refreshedCompanyIds: result.refreshedCompanyIds });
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
      setQueueRefresh({ refreshedCompanyIds: [] });
    } catch (error) {
      setImportState({ state: 'error', message: error instanceof Error ? error.message : 'The import failed.' });
    }
  }

  const searchTerm = query.trim().toLowerCase();
  const cases = queue.state === 'ready' ? queue.cases : [];
  const refreshedCompanyIds = queue.state === 'ready' ? queue.refreshedCompanyIds : undefined;
  const hasFilters = Object.values(filters).some(Boolean);
  const visible = cases.filter(item =>
    fundingFilters.every(({ key }) => !filters[key] || item[key] === filters[key]) &&
    (!searchTerm || [item.name, item.sector, item.stage].some(value => value?.toLowerCase().includes(searchTerm)))
  );
  const selected = visible.find(item => item.companyId === selection);
  const importing = importState.state === 'busy';

  return (
    <div className="workbench" data-sidebar-open={sidebarOpen ? '' : undefined}>
      <aside className="rail" aria-label="Workspace">
        <div className="rail-header">
          <a className="brand text-headline-semibold" href="/" aria-label="Heracles home"><img className="brand-icon" src="/heracles-icon.png" alt="" width={32} height={32} />{sidebarOpen && 'Heracles'}</a>
          <Button className="rail-toggle" variant="ghost" size="small" iconOnly leadingIcon={sidebarOpen ? RiMenuFoldLine : RiMenuUnfoldLine} aria-expanded={sidebarOpen} aria-controls="workspace-navigation" aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'} title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'} onClick={() => setSidebarOpen(open => !open)} />
        </div>
        <div className="rail-content" id="workspace-navigation" hidden={!sidebarOpen}>
          <nav aria-label="Main navigation">
            <a className="text-body-medium" href="#queue" aria-current={section.kind === 'queue' ? 'page' : undefined}><RiFileList2Line size={18} aria-hidden="true" /> Startup review</a>
            <a className="text-body-medium" href="#jobs" aria-current={section.kind === 'jobs' ? 'page' : undefined}><RiBriefcaseLine size={18} aria-hidden="true" /> Jobs</a>
            <a className="text-body-medium" href="#outreach" aria-current={section.kind === 'outreach' ? 'page' : undefined}><RiMailSendLine size={18} aria-hidden="true" /> Outreach</a>
          </nav>
          <div className="local-mode"><span className="local-mode-icon"><RiCloudLine size={17} aria-hidden="true" /></span><div className="text-body-2-medium">Private workspace{section.kind !== 'outreach' && <small className="text-caption-1-regular muted">{section.kind === 'jobs' ? 'Job data from Treg' : 'Funding data from Mindcase'}</small>}</div></div>
        </div>
      </aside>
      {section.kind === 'outreach' ? <OutreachBoard selectedListingId={section.listingId} /> : section.kind === 'jobs' ? <JobsBoard /> : <main className="workspace" id="queue">
        <header className="workspace-title">
          <div><h1 className="text-title-1-semibold">Startup review</h1><p className="text-body-regular muted">Review recently funded companies before researching a role.</p></div>
          <Button className="import-button" leadingIcon={RiDownloadCloud2Line} disabled={importing || queue.state === 'loading'} onClick={() => void syncFunding()}>
            {importState.state === 'busy' && importState.source === 'mindcase' ? 'Fetching funding…' : 'Fetch from Mindcase'}
          </Button>
        </header>
        <Accordion className="import-help" variant="separated">
          <AccordionItem title="Import a funding file instead" icon={RiUpload2Line} headingLevel={2}>
            <div className="import-help-body">
              <p>Upload a JSON object with <code>companies</code> and <code>rounds</code> arrays from the Mindcase exports. Include the company for each round.</p>
              <dl><div><dt>Companies</dt><dd><code>companyId</code>, <code>company</code>; optional <code>sector</code> and <code>website</code>.</dd></div><div><dt>Rounds</dt><dd><code>roundId</code>, <code>companyId</code>, <code>date</code> (YYYY-MM), <code>stage</code>; optional <code>amountUsd</code>.</dd></div></dl>
              <p>Up to 250 rows per array and 256 KB per file.</p>
              <Button variant="secondary" leadingIcon={RiUpload2Line} disabled={importing || queue.state === 'loading'} onClick={() => fileInput.current?.click()}>
                {importState.state === 'busy' && importState.source === 'file' ? 'Importing…' : 'Choose JSON file'}
              </Button>
              <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={importFile} />
            </div>
          </AccordionItem>
        </Accordion>
        <p className={importing && importState.source === 'mindcase' ? 'import-feedback busy text-body-regular muted' : importState.state === 'ok' ? 'import-feedback ok text-body-regular' : undefined} role="status">
          {importing && importState.source === 'mindcase' ? <><SpinnerGlyph size="sm" /> Checking recent funding rounds. This can take up to two minutes.</> : importState.state === 'ok' ? importState.message : ''}
        </p>
        <p className={importState.state === 'error' ? 'import-feedback error text-body-regular' : undefined} role="alert">{importState.state === 'error' ? importState.message : ''}</p>
        <div className="review-layout">
          <section className="queue-panel" aria-labelledby="funding-heading">
            <div className="queue-toolbar">
              <div className="queue-title">
                <h2 id="funding-heading" className="text-title-3-semibold">Funding queue</h2>
                {queue.state === 'ready' && <Counter className="case-count">{visible.length === cases.length ? cases.length : `${visible.length} of ${cases.length}`} {cases.length === 1 ? 'case' : 'cases'}</Counter>}
              </div>
              <div className="queue-search-row">
                <div className="queue-search" ref={searchField}>
                  <SearchField aria-label="Search funding cases" placeholder="Find a company…" shape="rounded" value={query} onChange={setQuery} isDisabled={!cases.length} />
                </div>
                {(hasFilters || searchTerm) && <Button variant="ghost" size="small" onClick={() => { setFilters(emptyFilters); setQuery(''); searchField.current?.querySelector('input')?.focus(); }}>Clear filters and search</Button>}
              </div>
              <div className="queue-filters" role="group" aria-label="Funding queue filters">
                {fundingFilters.map(({ key, label, all }) => {
                  const values = [filters[key], ...cases.map(item => item[key])];
                  const options = [...new Set(values.filter((value): value is string => value !== null && value !== ''))];
                  if (key === 'roundMonth') options.sort().reverse();
                  else options.sort((a, b) => a.localeCompare(b));
                  return (
                    <Select key={key} label={label} className="min-w-0" value={`filter:${filters[key]}`} onChange={value => setFilters(current => ({ ...current, [key]: String(value ?? 'filter:').slice('filter:'.length) }))} isDisabled={!cases.length}>
                      <SelectItem id="filter:" textValue={all}>{all}</SelectItem>
                      {options.map(value => {
                        const optionLabel = key === 'roundMonth' ? formatMonth(value) : value;
                        return <SelectItem key={value} id={`filter:${value}`} textValue={optionLabel}>{optionLabel}</SelectItem>;
                      })}
                    </Select>
                  );
                })}
              </div>
            </div>
            {queue.state === 'loading' && <p className="queue-loading text-body-regular muted" role="status"><SpinnerGlyph size="sm" /> Loading funding cases…</p>}
            {queue.state === 'error' && <div className="queue-message" role="alert"><h3 className="text-headline-semibold">Could not load the queue</h3><p>{queue.message}</p><Button variant="secondary" onClick={() => { setQueue({ state: 'loading' }); setQueueRefresh({ ...queueRefresh }); }}>Retry</Button></div>}
            {queue.state === 'ready' && !visible.length && (
              <div className="queue-empty"><span className="empty-illustration"><RiFileList2Line size={24} aria-hidden="true" /></span><h3 className="text-headline-semibold">{cases.length ? 'No matching companies' : 'Your queue is empty'}</h3><p className="text-body-regular muted">{cases.length ? 'Change the filters or search to see more companies.' : 'Fetch from Mindcase to add recently funded companies.'}</p></div>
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
                        <span><span className="company-name text-body-semibold">{item.name}</span><small className="text-caption-1-regular">{item.sector ?? labels[item.status]} <Chip variant="caption" color={refreshedCompanyIds?.has(item.companyId) ? 'blue' : 'neutral'}>{refreshedCompanyIds?.has(item.companyId) ? 'API refreshed' : 'Saved in DB'}</Chip></small></span><RiArrowRightSLine size={17} aria-hidden="true" />
                      </button>
                    </TableCell>
                    <TableCell>{item.stage}</TableCell><TableCell>{formatMonth(item.roundMonth)}</TableCell>
                  </TableRow>
                )}</TableBody>
              </Table>
            )}
          </section>
          <section className="detail-panel" id="case-details" ref={detailsPanel} tabIndex={-1} aria-labelledby="detail-heading"><h2 id="detail-heading" className="text-title-3-semibold">Company details</h2><CaseDetails item={selected} refreshed={selected !== undefined && refreshedCompanyIds?.has(selected.companyId) === true} /></section>
        </div>
      </main>}
    </div>
  );
}
